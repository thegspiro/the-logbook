"""
Inventory Service

Business logic for inventory management including items, categories,
assignments, checkouts, maintenance, and reporting.
"""

import copy
import json
import re
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from io import BytesIO
from typing import (
    Any,
    Callable,
    Dict,
    Iterable,
    List,
    Literal,
    Mapping,
    Optional,
    Sequence,
    Set,
    Tuple,
)
from uuid import UUID

from fastapi import HTTPException
from loguru import logger
from sqlalchemy import (
    ColumnElement,
    String,
    and_,
    case,
    cast,
    delete,
    exists,
    func,
    literal,
    not_,
    null,
    or_,
    select,
    update,
)
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import load_only, selectinload
from sqlalchemy.sql import Select

from app.core import permissions as permission_registry
from app.core.audit import log_audit_event
from app.core.utils import generate_uuid
from app.models.apparatus import (
    CheckTemplateCompartment,
    CheckTemplateItem,
    EquipmentCheckTemplate,
)
from app.models.inventory import (
    MEDICAL_ITEM_TYPES,
    AssignmentType,
    ChargeStatus,
    CheckOutRecord,
    DepartureClearance,
    EquipmentKit,
    EquipmentKitItem,
    EquipmentRequest,
    InventoryActionType,
    InventoryCategory,
    InventoryImpactPlan,
    InventoryItem,
    InventoryItemPin,
    InventoryLabelPrint,
    InventoryLot,
    InventoryLotRecall,
    InventoryNfcScanAction,
    InventoryStockRequest,
    InventoryVendor,
    InventoryVendorContact,
    IssuanceAllowance,
    ItemAssignment,
    ItemCondition,
    ItemIssuance,
    ItemStatus,
    ItemType,
    ItemVariantGroup,
    MaintenanceRecord,
    MaintenanceType,
    MemberSizePreferences,
    NFPAInspectionDetail,
    NFPAItemCompliance,
    ReorderReceipt,
    ReorderRequest,
    ReorderStatus,
    RequestStatus,
    ReturnRequest,
    ReturnRequestStatus,
    ReturnRequestType,
    StockRequestKind,
    StorageArea,
    TrackingType,
    WriteOffReason,
    WriteOffRequest,
    WriteOffStatus,
    lot_key,
)
from app.models.inventory_stock_movement import (
    InventoryStockMovement,
    StockMovementReason,
    note_stock_change,
)
from app.models.location import Location
from app.models.notification import NotificationLog
from app.models.operational_rank import OperationalRank
from app.models.user import (
    ACTIVE_ACCOUNT_STATUSES,
    MembershipType,
    Organization,
    Position,
    User,
    UserStatus,
)
from app.schemas.inventory import INSPECTION_MAINTENANCE_TYPES, is_inspection_type
from app.schemas.user import resolve_profile_visibility
from app.services.inventory_sightings import add_sighting, record_creation_sightings
from app.services.separation_of_duties import assert_different_person
from app.utils.color_names import canonical_color, normalize_color
from app.utils.counted import counted
from app.utils.election_pdf_style import department_identity
from app.utils.garment_styles import (
    FIT_NEUTRAL,
    FIT_VALUES,
    fit_of,
    format_style_attributes,
    normalize_style_attributes,
    primary_style,
    style_combinations,
)
from app.utils.held_positions import member_holds_position
from app.utils.impact_plan_pdf import render_impact_plan_pdf
from app.utils.item_dates import item_date_error, touches_item_dates
from app.utils.item_value import unit_value
from app.utils.label_renderer import (
    SYMBOLOGY_CODE128,
    LabelSpec,
    printable_label_value,
    render_labels,
    sanitize_barcode_value,
)
from app.utils.lot_expiry import refuse_later_expiry
from app.utils.member_names import format_display_name
from app.utils.membership import MemberStatus
from app.utils.model_updates import apply_updates, reject_null_for_required
from app.utils.name_matching import best_matches, normalize_name
from app.utils.org_locks import (
    INVENTORY_CATEGORY_NAMES,
    lock_organization_row,
    lock_organization_scope,
)
from app.utils.org_scoping import assert_in_org, is_in_org
from app.utils.org_timezone import (
    local_day_start_utc,
    resolve_org_today,
    resolve_scheduling_timezone,
    scheduling_timezone,
    today_in,
)
from app.utils.sql_results import rows_affected
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

# How many of a low-stock category's items a report names.
LOW_STOCK_ITEMS_PER_CATEGORY = 5

# Not quoting the name: a 255-character name would push the detail past
# sanitize_error_message's length cap and the officer would read nothing.
CATEGORY_NAME_TAKEN = (
    "A category with this name already exists at this level. "
    "Choose a different name."
)

# Valid status→condition combinations.  If a status is listed here,
# only the listed conditions are allowed.
#
# AVAILABLE excludes POOR/DAMAGED/OUT_OF_SERVICE so an item cannot become
# distributable while unsafe -- assign/checkout/issue all gate on
# status == AVAILABLE, so this one entry closes that path everywhere.
# Mirrors the unsafe-condition check review_return_request already applies
# when receiving a physical return (it sets IN_MAINTENANCE rather than
# AVAILABLE for the same three conditions, via a direct attribute set that
# does not go through this validator).
_VALID_STATE_COMBOS: dict[ItemStatus, set[ItemCondition] | None] = {
    ItemStatus.RETIRED: {ItemCondition.RETIRED},
    ItemStatus.AVAILABLE: {
        ItemCondition.EXCELLENT,
        ItemCondition.GOOD,
        ItemCondition.FAIR,
    },
}

# Conditions that are forced when entering a status
_FORCED_CONDITION: dict[ItemStatus, ItemCondition] = {
    ItemStatus.RETIRED: ItemCondition.RETIRED,
}

# Statuses that require assigned_to_user_id to be set
_REQUIRES_ASSIGNED_USER = {ItemStatus.ASSIGNED}

# INV2-26: approving one closed every member's issuance of the item, and a
# write-off carries no quantity to say how many units were lost.
_POOL_ITEM_NOT_WRITTEN_OFF = (
    "Pool items cannot be written off whole. Return the units as damaged, or "
    "correct the stock count."
)

_POOL_ITEM_IS_ISSUED = (
    "Pool items are issued from stock, not checked out or assigned whole. "
    "Use Issue for pool items."
)

#: How far ahead the inventory summary counts maintenance as due. The
#: Maintenance page its badge opens lists the same window.
MAINTENANCE_WINDOW_DAYS = 90

# Pool stock that must not be handed out, whatever `active` says. The item edit
# form derives a quarantine status from an unsafe condition (poor, damaged,
# out-of-service, retired), and `active` stays true on a newly quarantined item,
# so the scan/distribution and direct issuance paths would still dispense gear
# the form had just recorded as unserviceable. Every pool issuance path in this
# service — distribute_items, bulk_issue_from_pool, bulk_issue_from_plan, the
# request-fulfilment paths — funnels through issue_from_pool, so this is the
# one gate.
# What a reorder action does, for a sentence that says it cannot be done.
_REORDER_ACTION_WORDS = {
    "approve": "approved",
    "mark_ordered": "marked as ordered",
    "cancel": "canceled",
    "close_short": "closed as delivered short",
}

_UNISSUABLE_STATUSES = {
    ItemStatus.IN_MAINTENANCE,
    ItemStatus.RETIRED,
    ItemStatus.LOST,
    ItemStatus.STOLEN,
}
_UNISSUABLE_CONDITIONS = {
    ItemCondition.POOR,
    ItemCondition.DAMAGED,
    ItemCondition.OUT_OF_SERVICE,
    ItemCondition.RETIRED,
}

# Conditions observed on a returned item that require a follow-up (maintenance,
# write-off or charge review). Shared by a return's receipt and by the
# inspection of a notice received another way, so both grade a condition alike.
_UNSAFE_RETURN_CONDITIONS = {
    ItemCondition.POOR,
    ItemCondition.DAMAGED,
    ItemCondition.OUT_OF_SERVICE,
}


# The line return_to_pool adds to an issuance for each partial return.
_PARTIAL_RETURN_RE = re.compile(r"^Partial return: (\d+) unit", re.MULTILINE)


def _append_note(existing: Optional[str], addition: Optional[str]) -> Optional[str]:
    """Join a note onto whatever the row already carries.

    Both return paths record a write-off on the issuance before they settle
    its return notes, and both then *assigned* those notes — erasing the only
    record that the returned units did not rejoin stock, in exactly the case
    it exists for (a full return of unserviceable gear). A full return also
    landed on top of any earlier partial return's note.
    """
    parts = [part.strip() for part in (existing, addition) if part and part.strip()]
    return "\n".join(parts) or None


def _first_iso(*values: Optional[date]) -> str:
    """ISO form of the first value that is set, for an item-history row.

    The last candidate is always the row's ``created_at``, which the database
    fills by default; a row with none of them set is corrupt, and the
    timeline cannot place it.
    """
    for value in values:
        if value is not None:
            return value.isoformat()
    raise ValueError("Item history row has no timestamp")


def _enum_member(value):
    """An ItemCondition however the caller spelled it, or None.

    `return_condition` reaches return_to_pool as the enum from the endpoint and
    as its raw string from a few service callers, and a set membership test on
    the wrong one silently answers False — which here would mean shipping a
    damaged unit back out.
    """
    if value is None or isinstance(value, ItemCondition):
        return value
    try:
        return ItemCondition(str(value).strip().lower())
    except ValueError:
        return None


# Inventory barcode scheme — a single rule used everywhere: a human-readable
# sequential number per organization, ``<prefix><zero-padded number>`` with a
# 6-digit minimum (e.g. INV-000001, INV-000002, ...). The prefix (default
# "INV-") and the running counter live in organization.settings["barcode"].
DEFAULT_BARCODE_PREFIX = "INV-"
BARCODE_MIN_DIGITS = 6

# Storage areas run their own series in the same format so a scanned code is
# unambiguous: "SA-000001" is a place, "INV-000001" is a thing that sits in
# one. Counter lives in organization.settings["storage_area_barcode"].
DEFAULT_STORAGE_AREA_BARCODE_PREFIX = "SA-"
STORAGE_AREA_BARCODE_SETTINGS_KEY = "storage_area_barcode"


def _format_sequential_barcode(prefix: str, number: int) -> str:
    """Render a sequential barcode, e.g. ``INV-000001``."""
    return f"{prefix}{number:0{BARCODE_MIN_DIGITS}d}"


# Sizes whose display form is not just the code upper-cased. Mirrors the
# frontend's STANDARD_SIZES labels so an item named here matches the label the
# member picked from.
_SIZE_LABELS = {
    "xxl": "XXL",
    "xxxl": "3XL",
    "xxxxl": "4XL",
    "one_size": "One Size",
    "custom": "Custom",
}


def _size_label(size: str) -> str:
    """Display form of a stored size code — ``l`` reads as ``L``.

    Numeric sizes (boot 10.5, waist 34) are returned unchanged; upper-casing
    them would be a no-op but the explicit path keeps that obvious.
    """
    code = (size or "").strip()
    if not code:
        return ""
    # Accept a value that has already been through here ("One Size") as well as
    # the stored code ("one_size").
    key = code.lower().replace(" ", "_")
    if key in _SIZE_LABELS:
        return _SIZE_LABELS[key]
    if any(character.isdigit() for character in code):
        return code
    if "_" in code or " " in code:
        return code.replace("_", " ").title()
    return code.upper()


# Starter categories offered by the guided setup workflow.
#
# A category is the switch that decides which fields the item form shows and
# which compliance machinery runs, so a department that starts from an empty
# list either invents its own scheme or (more often) files everything under one
# catch-all and loses maintenance and NFPA tracking. These presets are the
# fire-service defaults a new quartermaster would otherwise have to know to
# ask for; they are ordinary categories once created and can be edited or
# deleted like any other.
CATEGORY_PRESETS: List[Dict[str, Any]] = [
    {
        "key": "turnout_gear",
        "name": "Turnout Gear",
        "description": "Coats, pants, and liners issued to a member.",
        "item_type": ItemType.PPE,
        "requires_assignment": True,
        "requires_serial_number": True,
        "requires_maintenance": True,
        "nfpa_tracking_enabled": True,
        "low_stock_threshold": None,
    },
    {
        "key": "helmets",
        "name": "Helmets",
        "description": "Structural and wildland helmets, shields, and liners.",
        "item_type": ItemType.PPE,
        "requires_assignment": True,
        "requires_serial_number": True,
        "requires_maintenance": True,
        "nfpa_tracking_enabled": True,
        "low_stock_threshold": None,
    },
    {
        "key": "boots_gloves_hoods",
        "name": "Boots, Gloves & Hoods",
        "description": "Sized PPE issued per member and replaced on wear.",
        "item_type": ItemType.PPE,
        "requires_assignment": True,
        "requires_serial_number": False,
        "requires_maintenance": False,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": 10,
    },
    {
        "key": "scba",
        "name": "SCBA",
        "description": "Packs, masks, and cylinders on a flow-test cycle.",
        "item_type": ItemType.PPE,
        "requires_assignment": False,
        "requires_serial_number": True,
        "requires_maintenance": True,
        "nfpa_tracking_enabled": True,
        "low_stock_threshold": None,
    },
    {
        "key": "station_uniforms",
        "name": "Station Uniforms",
        "description": "Job shirts, t-shirts, and duty pants kept in sizes.",
        "item_type": ItemType.UNIFORM,
        "requires_assignment": True,
        "requires_serial_number": False,
        "requires_maintenance": False,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": 10,
    },
    {
        "key": "dress_uniforms",
        "name": "Dress Uniforms",
        "description": "Class A coats, trousers, covers, and insignia.",
        "item_type": ItemType.UNIFORM,
        "requires_assignment": True,
        "requires_serial_number": False,
        "requires_maintenance": False,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": None,
    },
    {
        "key": "hand_tools",
        "name": "Hand Tools",
        "description": "Irons, axes, hooks, and other truck-company tools.",
        "item_type": ItemType.TOOL,
        "requires_assignment": False,
        "requires_serial_number": False,
        "requires_maintenance": True,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": None,
    },
    {
        "key": "power_equipment",
        "name": "Power Equipment",
        "description": "Saws, fans, and extrication tools on a service cycle.",
        "item_type": ItemType.TOOL,
        "requires_assignment": False,
        "requires_serial_number": True,
        "requires_maintenance": True,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": None,
    },
    {
        "key": "hose_appliances",
        "name": "Hose & Appliances",
        "description": "Hose, nozzles, and adapters carried on apparatus.",
        "item_type": ItemType.EQUIPMENT,
        "requires_assignment": False,
        "requires_serial_number": False,
        "requires_maintenance": True,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": None,
    },
    {
        "key": "ladders",
        "name": "Ladders",
        "description": "Ground ladders on an annual test cycle.",
        "item_type": ItemType.EQUIPMENT,
        "requires_assignment": False,
        "requires_serial_number": True,
        "requires_maintenance": True,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": None,
    },
    {
        "key": "radios",
        "name": "Radios & Pagers",
        "description": "Portables, chargers, and pagers issued by serial.",
        "item_type": ItemType.ELECTRONICS,
        "requires_assignment": True,
        "requires_serial_number": True,
        "requires_maintenance": False,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": None,
    },
    {
        "key": "ems_supplies",
        "name": "EMS Supplies",
        "description": "Consumables restocked by quantity and expiration.",
        "item_type": ItemType.CONSUMABLE,
        "requires_assignment": False,
        "requires_serial_number": False,
        "requires_maintenance": False,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": 20,
    },
    {
        "key": "station_supplies",
        "name": "Station Supplies",
        "description": "Cleaning and household stock reordered by quantity.",
        "item_type": ItemType.CONSUMABLE,
        "requires_assignment": False,
        "requires_serial_number": False,
        "requires_maintenance": False,
        "nfpa_tracking_enabled": False,
        "low_stock_threshold": 15,
    },
]


# Keys in a label's ``extra_lines`` that take a line *off* rather than add one.
# The asset tag and serial number print by default, so leaving them out needs
# a signal of its own; carrying it in ``extra_lines`` lets it reach the network
# print path, whose shared request has no other per-module field.
LABEL_HIDE_ASSET_TAG = "no_asset_tag"
LABEL_HIDE_SERIAL_NUMBER = "no_serial_number"
# Leaves the item name off, for a tag too small to carry it and the code.
LABEL_HIDE_NAME = "no_name"
# Joins a storage area to its parents. ASCII, because the ZPL and ESC/POS
# renderers drop anything a printer's font may not carry.
_AREA_PATH_SEPARATOR = " > "

# Editing one of these on a completed record can change which inspection an
# item's dates come from.
_INSPECTION_CLOCK_FIELDS = {
    "maintenance_type",
    "completed_date",
    "next_due_date",
    "is_completed",
}

_RETIRE_VIA_RETIRE_ACTION = "Use the item's retire action to deactivate it"

# Identifiers checked for a clash before an insert/update reaches the matching
# uq_item_org_* constraint. serial_number has its own wrapper; these two are
# the ones whose violation used to surface as a generic error.
_UNIQUE_IDENTIFIERS: Tuple[Tuple[Literal["asset_tag", "barcode"], str], ...] = (
    ("asset_tag", "Asset tag"),
    ("barcode", "Barcode"),
)


# How many item names a fuzzy search will rank. Names are short and the scan is
# one narrow SELECT, so this is generous; it exists so a catalog that grows far
# past any realistic department cannot turn every keystroke into a full-table
# read. Items past it are simply not considered, and a warning is logged.
_FUZZY_CANDIDATE_CAP = 5000


class ItemOutsideDomainError(LookupError):
    """A domain-scoped bulk write named an item outside that domain.

    Raised by ``add_lots_bulk`` after its under-lock recheck; the medical
    supplies route answers it with the same 404 its preflight gives.
    """


class ItemNameTakenOutsideDomainError(LookupError):
    """A domain-scoped create-if-absent found the name filed in another domain.

    Raised rather than handing the row back: the caller asked for an item in
    its own domain, and linking a gear row from the medical page would leave
    the supply officer with a check position they cannot see on their own
    list. Carries no details of the other row on purpose — a medical-only
    officer is told the name is in use, not what it is.
    """


class CategoryHasItemsError(ValueError):
    """A category still holds items and the caller named nowhere to move them.

    A ValueError so a caller that does not care to tell it apart still gets a
    400; the medical route catches it first to answer 409, because the request
    is well-formed and the conflict is with stored data the caller can resolve.
    """

    def __init__(self, item_count: int) -> None:
        self.item_count = item_count
        noun = "supply uses" if item_count == 1 else "supplies use"
        super().__init__(
            f"{item_count} {noun} this category. "
            "Choose a category to move them to before deleting it."
        )


class LotHoldsUnitsError(ValueError):
    """A stock lot still holding units cannot be deleted (INV2-14).

    Deleting it removed the units from the count with no record of where they
    went. Setting the quantity to 0 first is that record: the lot stays, with
    the count an officer entered.
    """

    def __init__(self, quantity: int) -> None:
        super().__init__(
            f"This lot still holds {quantity} unit{'' if quantity == 1 else 's'}, "
            "so it cannot be deleted. Set its quantity to 0 first."
        )


class LotQuantityChangedError(ValueError):
    """The lot's count moved after the editor loaded it (INV2-11, a 409)."""

    def __init__(self, current: int) -> None:
        super().__init__(
            f"This lot's quantity changed to {current} while you were editing. "
            "Nothing was saved. Check the current count and try again."
        )


class IssuanceChargeChangedError(ValueError):
    """The applied charge is not the one the officer was looking at (a 409)."""

    def __init__(self, current: Decimal) -> None:
        super().__init__(
            f"This charge changed to ${current:,.2f} while you had it open. "
            "Nothing was saved. Check the current charge and try again."
        )


class LotReceivedAgainstReorderError(ValueError):
    """A stock lot is the record of a reorder's receipt and cannot be deleted.

    ``reorder_receipts.inventory_lot_id`` is RESTRICT and NOT NULL: the
    receipt is how the reorder knows what arrived, so the lot outlives a
    mistaken count. A ValueError so a caller that does not tell it apart
    still answers 400; the lot routes catch it first to answer 409.
    """

    def __init__(self, reorder_label: str) -> None:
        self.reorder_label = reorder_label
        super().__init__(
            f"This lot was received against reorder {reorder_label}, so it "
            "cannot be deleted. Adjust its quantity to 0 instead."
        )


class StorageAreaNotEmptyError(ValueError):
    """A storage area still holds items or nested areas.

    Deactivating it would leave its items pointing at an area no list shows
    (their location reads "--" everywhere) and its nested areas under a parent
    that has vanished. A ValueError for callers that do not tell it apart; the
    route catches it first to answer 409.
    """

    def __init__(
        self, item_count: int, child_count: int, missing_count: int = 0
    ) -> None:
        self.item_count = item_count
        self.child_count = child_count
        self.missing_count = missing_count
        parts = []
        if item_count:
            parts.append(f"{item_count} item{'' if item_count == 1 else 's'}")
        if missing_count:
            parts.append(
                f"{missing_count} lost or stolen item"
                f"{'' if missing_count == 1 else 's'}"
            )
        if child_count:
            parts.append(f"{child_count} nested area{'' if child_count == 1 else 's'}")
        super().__init__(
            f"This storage area still holds {' and '.join(parts)}. "
            "Move them to another area first."
        )


def storage_area_paths(areas) -> Dict[str, str]:
    """Map each area id to "Parent > Child", walking ``parent_id``.

    ``areas`` is every area of one organization. The walk is bounded by the
    ids it has seen, so a cycle in stored data cannot hang label printing.
    """
    by_id = {str(a.id): a for a in areas}
    paths: Dict[str, str] = {}
    for area in areas:
        parts: List[str] = []
        seen: set = set()
        cur = area
        while cur is not None and str(cur.id) not in seen:
            seen.add(str(cur.id))
            parts.insert(0, cur.name)
            cur = by_id.get(str(cur.parent_id)) if cur.parent_id else None
        paths[str(area.id)] = _AREA_PATH_SEPARATOR.join(parts)
    return paths


def _build_extra_lines(
    item,
    extra_lines: Optional[List[str]],
    area_paths: Optional[Dict[str, str]] = None,
) -> str:
    """Build a single extra info string from requested fields.

    *extra_lines* is a list of field keys the user wants printed below
    the identifier line (e.g. ``["location", "category"]``).
    Only fields that have a non-empty value on the item are included.
    The inventory print page builds the same line for its preview; keep the
    two in step when adding a field.
    """
    if not extra_lines:
        return ""
    parts: list[str] = []
    for key in extra_lines:
        if key == "location":
            # Nobody reading a printed label can use a record id, so a place
            # whose name is not known is left off.
            loc = getattr(item, "location", None)
            if loc and getattr(loc, "name", None):
                parts.append(str(loc.name))
        elif key == "category":
            cat = getattr(item, "category", None)
            if cat and getattr(cat, "name", None):
                parts.append(cat.name)
        elif key == "condition":
            cond = getattr(item, "condition", None)
            if cond:
                val = cond.value if hasattr(cond, "value") else str(cond)
                parts.append(val.replace("_", " ").title())
        elif key == "size":
            size = getattr(item, "size", None)
            if size:
                parts.append(str(size))
        elif key == "storage_area":
            area_id = getattr(item, "storage_area_id", None)
            path = (area_paths or {}).get(str(area_id)) if area_id else None
            if path:
                parts.append(path)
        elif key.startswith("custom:"):
            parts.append(key.split(":", 1)[1])
    return " | ".join(parts)


def is_pool_without_stock(item_data: Dict[str, Any]) -> bool:
    """Whether this row is pool-tracked and carries no usable count.

    The rule the *list-oriented* create paths keep and the single-item create
    deliberately does not. Pasting or importing a stock list is an act of
    entering counts, so a pool line reading zero is a mis-parsed spreadsheet
    column; creating one catalog row by hand — from a checklist position, say —
    knows the item exists and nothing about what is on the shelf.

    One definition, because ``create_items_bulk`` and the CSV import are two
    callers of the same rule and drifting them apart is how the CSV path
    silently lost it once already.

    A supply kept on the apparatus only has no shelf to count, so a zero is
    what its row should say, not a mis-parse.
    """
    return (
        item_data.get("tracking_type") == "pool"
        and item_data.get("quantity", 1) < 1
        and not item_data.get("apparatus_only")
    )


def _status_words(item: "InventoryItem") -> str:
    """An item's status as an officer reads it: "checked out"."""
    return str(getattr(item.status, "value", item.status)).replace("_", " ")


def overdue_checkout_clause(now: datetime) -> Any:
    """``InventoryService.checkout_is_overdue`` as a SQL condition.

    The dashboard's Overdue returns tile and the Overdue tab it links to both
    use this, so the tile counts exactly the loans the tab lists (DASH-37). The
    tile used to add every loan whose stored flag was set, including one
    extended since the daily task flagged it. A module function rather than a
    method, so code that swaps the service class out still gets real SQL.
    """
    return and_(
        CheckOutRecord.is_returned.is_(False),
        or_(
            CheckOutRecord.expected_return_at < now,
            and_(
                CheckOutRecord.expected_return_at.is_(None),
                CheckOutRecord.is_overdue.is_(True),
            ),
        ),
    )


class StockRequestKeyReusedError(ValueError):
    """A client sent one change's key with another change."""


@dataclass(frozen=True)
class _StockClaim:
    """The key row a stock change is being made under. The id alone, since a
    rollback inside the change expires the row itself."""

    id: str


def _line_key(idempotency_key: Optional[str], line: int) -> Optional[str]:
    """The key of one line of a batch, from the batch's own."""
    return f"{idempotency_key}:{line}" if idempotency_key else None


class InventoryService:
    """Service for inventory management"""

    def __init__(self, db: AsyncSession):
        self.db = db
        # Set when a stock change was a resend: nothing moved, so the endpoint
        # has nothing new to audit or announce.
        self.repeated_request = False
        # Per-request memo for the requestable catalog's eligibility check.
        # The service is constructed per request, so this cannot outlive the
        # caller whose rank/positions it holds.
        self._rank_order_cache: Optional[Tuple[str, Optional[int]]] = None
        self._position_slug_cache: Optional[Tuple[str, Set[str]]] = None

    async def _next_barcode_in_series(
        self,
        organization_id,
        *,
        settings_key: str,
        default_prefix: str,
        exists,
    ) -> str:
        """Assign the next sequential barcode in one of the org's series.

        Format: ``<prefix><zero-padded number>`` (e.g. ``INV-000001``). The
        prefix and running counter live in ``organization.settings[settings_key]``
        (mirroring the membership-number scheme in OrganizationService).

        The organization row is locked ``FOR UPDATE`` for the read-increment so
        concurrent creates in the same org get distinct numbers. Any number
        already taken (e.g. a manually-entered barcode) is skipped, which
        *exists* answers for the series being drawn from.
        """
        org_id = str(organization_id)
        org = await lock_organization_row(self.db, org_id)
        if org is None:
            raise ValueError("Organization not found")

        settings = copy.deepcopy(org.settings or {})
        barcode_cfg = settings.get(settings_key) or {}
        prefix = barcode_cfg.get("prefix", default_prefix)
        number = int(barcode_cfg.get("next_number", 1))

        barcode = _format_sequential_barcode(prefix, number)
        while await exists(org_id, barcode):
            number += 1
            barcode = _format_sequential_barcode(prefix, number)

        barcode_cfg["prefix"] = prefix
        barcode_cfg["next_number"] = number + 1
        settings[settings_key] = barcode_cfg
        # Reassign the whole dict so SQLAlchemy detects the nested change
        # (Organization.settings is a MutableDict; see CLAUDE.md Pitfall #12).
        org.settings = settings
        await self.db.flush()
        return barcode

    async def _next_sequential_barcode(self, organization_id) -> str:
        """Next item barcode for the organization (default ``INV-000001``).

        The per-org unique constraint on ``inventory_items.barcode`` is the
        final backstop behind the skip-if-taken loop.
        """
        return await self._next_barcode_in_series(
            organization_id,
            settings_key="barcode",
            default_prefix=DEFAULT_BARCODE_PREFIX,
            exists=self._barcode_exists,
        )

    async def next_storage_area_barcode(self, organization_id) -> str:
        """Next storage-area barcode for the organization (``SA-000001``).

        Every storage area carries a barcode so a shelf can be scanned the same
        way an item can; the caller assigns this at create time rather than
        leaving it to whoever remembers to type one in.
        """
        return await self._next_barcode_in_series(
            organization_id,
            settings_key=STORAGE_AREA_BARCODE_SETTINGS_KEY,
            default_prefix=DEFAULT_STORAGE_AREA_BARCODE_PREFIX,
            exists=self._storage_area_barcode_exists,
        )

    async def _barcode_exists(self, org_id: str, barcode: str) -> bool:
        """Whether a barcode is already used by an item in the organization."""
        existing = await self.db.scalar(
            select(InventoryItem.id)
            .where(
                InventoryItem.organization_id == org_id,
                InventoryItem.barcode == barcode,
            )
            .limit(1)
        )
        return existing is not None

    async def _storage_area_barcode_exists(self, org_id: str, barcode: str) -> bool:
        """Whether a barcode is already used by a storage area in the org.

        Inactive (soft-deleted) areas count as taken — their labels are still
        stuck to the physical shelf.
        """
        existing = await self.db.scalar(
            select(StorageArea.id)
            .where(
                StorageArea.organization_id == org_id,
                StorageArea.barcode == barcode,
            )
            .limit(1)
        )
        return existing is not None

    async def storage_area_barcode_in_use(
        self, org_id: str, barcode: str, exclude_area_id: Optional[str] = None
    ) -> bool:
        """Whether a typed barcode already names another shelf or an item.

        Without regard to case, as the scan lookup reads it. A deactivated
        shelf still counts: its label is on the wall.
        """
        code = barcode.strip().upper()
        areas = select(StorageArea.id).where(
            StorageArea.organization_id == org_id,
            func.upper(StorageArea.barcode) == code,
        )
        if exclude_area_id:
            areas = areas.where(StorageArea.id != exclude_area_id)
        if await self.db.scalar(areas.limit(1)) is not None:
            return True
        item = await self.db.scalar(
            select(InventoryItem.id)
            .where(
                InventoryItem.organization_id == org_id,
                func.upper(InventoryItem.barcode) == code,
            )
            .limit(1)
        )
        return item is not None

    # ------------------------------------------------------------------
    # Notification helper
    # ------------------------------------------------------------------

    async def _queue_inventory_notification(
        self,
        organization_id,
        user_id,
        action_type,
        item: "InventoryItem",
        quantity: int = 1,
        performed_by=None,
    ) -> None:
        """Queue a delayed notification for an inventory change."""
        try:
            from app.services.inventory_notification_service import (
                InventoryNotificationService,
            )

            svc = InventoryNotificationService(self.db)
            await svc.queue_notification(
                organization_id=str(organization_id),
                user_id=str(user_id),
                action_type=action_type,
                item=item,
                quantity=quantity,
                performed_by=str(performed_by) if performed_by else None,
            )
        except Exception as e:
            # Notification queue failure must not break the primary operation
            logger.warning(f"Failed to queue inventory notification: {e}")

    async def _queue_retirement_notifications(
        self, item: "InventoryItem", organization_id, performed_by=None
    ) -> None:
        """Notify every member currently holding *item* that it has been
        retired/written off out of their possession.

        Covers both individual items (the assigned holder) and pool items
        (everyone with an open issuance). Without this, a member's assigned
        gear can vanish from inventory with no notice.
        """
        if item.assigned_to_user_id:
            await self._queue_inventory_notification(
                organization_id,
                item.assigned_to_user_id,
                InventoryActionType.RETIRED,
                item,
                performed_by=performed_by,
            )

        if item.tracking_type == TrackingType.POOL:
            result = await self.db.execute(
                select(ItemIssuance).where(
                    ItemIssuance.item_id == item.id,
                    ItemIssuance.organization_id == str(organization_id),
                    ItemIssuance.is_returned.is_(False),
                )
            )
            for issuance in result.scalars().all():
                await self._queue_inventory_notification(
                    organization_id,
                    issuance.user_id,
                    InventoryActionType.RETIRED,
                    item,
                    quantity=issuance.quantity_issued,
                    performed_by=performed_by,
                )

    async def _close_return_notices_for_write_off(
        self, item: "InventoryItem", organization_id, closed_by, now: datetime
    ) -> None:
        """Close members' open return notices for an item being written off.

        The holding each one names has just ended, so receiving it would be
        refused and the notice would sit in the queue for good.
        """
        await self.db.execute(
            update(ReturnRequest)
            .where(
                ReturnRequest.item_id == item.id,
                ReturnRequest.organization_id == str(organization_id),
                ReturnRequest.status == ReturnRequestStatus.REQUESTED,
            )
            .values(
                status=ReturnRequestStatus.DENIED,
                reviewed_by=str(closed_by),
                reviewed_at=now,
                review_notes="Closed because the item was written off.",
            )
            .execution_options(synchronize_session="fetch")
        )

    async def _release_item_holders(
        self, item: "InventoryItem", organization_id
    ) -> None:
        """Close out a written-off item's outstanding records so it no longer
        appears in any member's equipment list.

        The active assignment is ended and the item is
        unassigned, and any open checkout is closed: a checkout does not set
        ``assigned_to_user_id``, and one left open kept counting as overdue
        and, checked in later, returned the written-off item to service. Pool
        items never reach here: a write-off of one is refused (INV2-26).
        """
        now = datetime.now(timezone.utc)

        if item.assigned_to_user_id:
            asgn_result = await self.db.execute(
                select(ItemAssignment)
                .where(ItemAssignment.item_id == item.id)
                .where(ItemAssignment.is_active.is_(True))
            )
            for assignment in asgn_result.scalars().all():
                assignment.is_active = False
                assignment.returned_date = now
                assignment.return_condition = ItemCondition.OUT_OF_SERVICE
            item.assigned_to_user_id = None
            item.assigned_date = None

        checkout_result = await self.db.execute(
            select(CheckOutRecord).where(
                CheckOutRecord.item_id == item.id,
                CheckOutRecord.organization_id == str(organization_id),
                CheckOutRecord.is_returned.is_(False),
            )
        )
        for checkout in checkout_result.scalars().all():
            checkout.is_returned = True
            checkout.is_overdue = False
            checkout.checked_in_at = now
            checkout.return_condition = ItemCondition.OUT_OF_SERVICE

    # ------------------------------------------------------------------
    # Shared helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _status_from_condition(
        return_condition: Optional[ItemCondition],
    ) -> ItemStatus:
        """Determine item status after return based on condition.

        Items returned in poor/damaged/out-of-service condition are
        auto-quarantined to IN_MAINTENANCE; a retired one goes to RETIRED;
        all others go to AVAILABLE.

        This is the single mapping from condition to a safe status, and every
        write path that sets one from the other uses it. Omitting RETIRED here
        produced AVAILABLE + retired — a pair _VALID_STATE_COMBOS rejects, so
        the row became uneditable by the very validator meant to prevent it.
        """
        if return_condition and return_condition in (
            ItemCondition.POOR,
            ItemCondition.DAMAGED,
            ItemCondition.OUT_OF_SERVICE,
        ):
            return ItemStatus.IN_MAINTENANCE
        if return_condition == ItemCondition.RETIRED:
            return ItemStatus.RETIRED
        return ItemStatus.AVAILABLE

    @staticmethod
    def _format_user_name(user) -> str:
        """Build 'First Last' display name, falling back to username."""
        if not user:
            return ""
        return (
            f"{user.first_name or ''} {user.last_name or ''}".strip()
            or user.username
            or ""
        )

    @staticmethod
    def _enum_value(obj) -> Any:
        """Return .value for enum instances, or the raw value otherwise."""
        return obj.value if obj and hasattr(obj, "value") else obj

    # ------------------------------------------------------------------
    # State validation helpers
    # ------------------------------------------------------------------

    @staticmethod
    def _validate_item_state(
        status_val: ItemStatus,
        condition_val: ItemCondition,
        assigned_to_user_id=None,
        *,
        check_combination: bool = True,
    ) -> Optional[str]:
        """Return an error string if the status/condition combination is invalid.

        ``check_combination=False`` skips only the status/condition pair rule,
        for an update that does not touch either field. The pair rule was
        introduced after rows carrying the forbidden combinations already
        existed, so applying it to the *resulting* state of every partial
        update made those rows permanently unsaveable — a quartermaster
        changing an item's storage location got "Invalid state" naming two
        fields the edit was not touching. The assigned-user rule always
        applies: it is about the resulting state, not about a transition.
        """
        allowed = _VALID_STATE_COMBOS.get(status_val) if check_combination else None
        if allowed is not None and condition_val not in allowed:
            return (
                f"Invalid state: status '{status_val.value}' requires condition "
                f"in {[c.value for c in allowed]}, got '{condition_val.value}'"
            )
        if status_val in _REQUIRES_ASSIGNED_USER and not assigned_to_user_id:
            return f"Status '{status_val.value}' requires an assigned user"
        return None

    @classmethod
    def _enforce_state_invariant(cls, item) -> None:
        """Quarantine an item whose stored status/condition pair is illegal.

        Write paths that set a condition without touching status can otherwise
        manufacture exactly the pair the validator forbids — AVAILABLE plus
        poor/damaged/out-of-service. That is not merely inconsistent: assign
        and checkout gate on status alone, so the item stays distributable
        while recorded as unsafe, and the item edit form can no longer save it.

        The item's own assignee has to be handed to the validator. Leaving it
        at the default None makes every ASSIGNED item read as invalid — the
        status requires an assignee — so completing maintenance on gear that
        is out with a member rewrote it to AVAILABLE while the assignment row
        stayed put, listing issued gear as ready to hand to somebody else.
        """
        if cls._validate_item_state(
            item.status,
            item.condition,
            getattr(item, "assigned_to_user_id", None),
        ):
            item.status = cls._status_from_condition(item.condition)

    async def _validate_category_requirements(
        self, item_data: Dict[str, Any], organization_id
    ) -> Optional[str]:
        """Validate that item_data satisfies category requires_* flags."""
        cat_id = item_data.get("category_id")
        if not cat_id:
            return None
        category = await self.get_category_by_id(cat_id, organization_id)
        if not category:
            # Fail closed: a category_id that isn't in the caller's org must be
            # rejected, not silently accepted. Otherwise a foreign category_id
            # persists on the org-stamped item (XC-1) and its name leaks back
            # through the eager-loaded `category` relationship on export.
            return "Invalid category"
        if category.requires_serial_number and not item_data.get("serial_number"):
            return f"Category '{category.name}' requires a serial number"
        if category.requires_maintenance and not item_data.get(
            "inspection_interval_days"
        ):
            return f"Category '{category.name}' requires an inspection interval"
        return None

    # ============================================
    # Category Management
    # ============================================

    @staticmethod
    def _category_sibling_key(
        name: Optional[str], parent_id: Any, item_type: Any
    ) -> Tuple[str, str, bool]:
        """What makes two categories siblings with the same name.

        Same parent (top level counts as one parent), same domain, and the
        name trimmed and case-folded — "Radios" and " radios" read as one
        category in a picker. The domain is medical or gear, not the exact
        item type: the gear page lists every non-medical type together, so a
        "Radios" filed as electronics and one filed as equipment would sit side
        by side there, while the medical page never shows a gear row at all.
        """
        try:
            medical = ItemType(InventoryService._enum_value(item_type)) in (
                MEDICAL_ITEM_TYPES
            )
        except ValueError:
            medical = False
        return (
            (name or "").strip().casefold(),
            str(parent_id) if parent_id else "",
            medical,
        )

    async def _assert_category_name_free(
        self,
        organization_id: UUID | str,
        name: Optional[str],
        parent_id: Any,
        item_type: Any,
        exclude_id: Optional[str] = None,
    ) -> None:
        """Refuse a name an active sibling already uses (owner decision 2026-11-01).

        A read-then-insert, so it runs under the department's category-name
        lock, and the sibling read is itself a locking read: a plain SELECT
        answers from the transaction's first-read snapshot and would miss a
        sibling committed while this request waited (Pitfall #27). The lock is
        per department rather than on the parent row because top-level
        categories have no parent row to lock.

        No database constraint backs this: installations already hold
        duplicates, which the owner chose to keep and flag rather than rewrite.
        Deactivated categories do not hold a name — they appear in no picker,
        and the setup presets treat them the same way.
        """
        await lock_organization_scope(
            self.db, organization_id, INVENTORY_CATEGORY_NAMES
        )
        wanted = self._category_sibling_key(name, parent_id, item_type)
        query = select(
            InventoryCategory.id,
            InventoryCategory.name,
            InventoryCategory.parent_category_id,
            InventoryCategory.item_type,
        ).where(
            InventoryCategory.organization_id == str(organization_id),
            InventoryCategory.active.is_(True),
        )
        if parent_id:
            query = query.where(InventoryCategory.parent_category_id == str(parent_id))
        else:
            query = query.where(InventoryCategory.parent_category_id.is_(None))
        if exclude_id:
            query = query.where(InventoryCategory.id != str(exclude_id))
        result = await self.db.execute(query.with_for_update())
        for row in result.all():
            key = self._category_sibling_key(
                row.name, row.parent_category_id, row.item_type
            )
            if key == wanted:
                raise ValueError(CATEGORY_NAME_TAKEN)

    async def flag_duplicate_category_names(
        self, organization_id: UUID | str, categories: Iterable[InventoryCategory]
    ) -> None:
        """Stamp ``duplicate_name`` on each category that shares its name.

        For the duplicates stored before names were checked: they are kept,
        and the list marks them so an officer can rename one. Counted over
        every active category in the department, not just the rows being
        returned, so a type-filtered list still flags a duplicate whose twin is
        filtered out. A deactivated category is never flagged.
        """
        result = await self.db.execute(
            select(
                InventoryCategory.name,
                InventoryCategory.parent_category_id,
                InventoryCategory.item_type,
            ).where(
                InventoryCategory.organization_id == str(organization_id),
                InventoryCategory.active.is_(True),
            )
        )
        counts: Dict[Tuple[str, str, bool], int] = {}
        for row in result.all():
            key = self._category_sibling_key(
                row.name, row.parent_category_id, row.item_type
            )
            counts[key] = counts.get(key, 0) + 1
        for category in categories:
            key = self._category_sibling_key(
                category.name, category.parent_category_id, category.item_type
            )
            category.duplicate_name = bool(category.active) and counts.get(key, 0) > 1

    async def create_category(
        self,
        organization_id: UUID | str,
        category_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[InventoryCategory], Optional[str]]:
        """Create a new inventory category"""
        try:
            # Rename "metadata" → "extra_data" (DB column name; "metadata" is reserved by SQLAlchemy)
            if "metadata" in category_data:
                category_data["extra_data"] = category_data.pop("metadata")
            # INV-4 (XC-1): a client-supplied parent must be in the caller's org.
            await assert_in_org(
                self.db,
                InventoryCategory,
                category_data.get("parent_category_id"),
                organization_id,
                allow_none=True,
                label="parent category",
            )
            await self._assert_category_name_free(
                organization_id,
                category_data.get("name"),
                category_data.get("parent_category_id"),
                category_data.get("item_type"),
            )
            category = InventoryCategory(
                organization_id=organization_id, created_by=created_by, **category_data
            )
            self.db.add(category)
            await self.db.commit()
            await self.db.refresh(category)
            return category, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def get_categories(
        self,
        organization_id: UUID | str,
        item_type: Optional[ItemType] = None,
        item_types: Optional[Iterable[ItemType]] = None,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
        active_only: bool = True,
        skip: int = 0,
        limit: int = 5000,
    ) -> List[InventoryCategory]:
        """Get categories for an organization with pagination.

        ``item_types`` / ``exclude_item_types`` scope the result to a domain,
        so the medical-supply page's category picker never offers a uniform
        category and the gear page's never offers a medical one.

        None of this method's three callers (the medical and gear category
        pickers, and the CSV-import name lookup) pass ``skip``/``limit`` —
        each treats the result as the organization's complete category set,
        with no pagination UI anywhere that could ask for a later page. A
        200-row default silently dropped every category past it, with no
        error and no way for the picker to reach them. Categories are a
        curated, hand-built structure (closer to positions than to
        donations or line items), so a high ceiling that will not realistically
        be hit is the correct bound here, not real pagination — unlike an
        actually-unbounded per-transaction table.
        """
        query = select(InventoryCategory).where(
            InventoryCategory.organization_id == str(organization_id)
        )

        include_types = set(item_types or ())
        if item_type:
            include_types.add(item_type)

        if include_types:
            query = query.where(InventoryCategory.item_type.in_(list(include_types)))

        if exclude_item_types:
            query = query.where(
                InventoryCategory.item_type.notin_(list(exclude_item_types))
            )

        if active_only:
            query = query.where(InventoryCategory.active.is_(True))

        query = query.order_by(InventoryCategory.name).offset(skip).limit(limit)

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_category_by_id(
        self, category_id: UUID, organization_id: UUID | str
    ) -> Optional[InventoryCategory]:
        """Get category by ID"""
        result = await self.db.execute(
            select(InventoryCategory)
            .where(InventoryCategory.id == str(category_id))
            .where(InventoryCategory.organization_id == str(organization_id))
        )
        inventory_category: Optional[InventoryCategory] = result.scalar_one_or_none()
        return inventory_category

    async def _assert_not_under_itself(
        self,
        category_id: UUID | str,
        parent_id: UUID | str,
        organization_id: UUID | str,
    ) -> None:
        """Refuse a parent that is the category itself or one of its descendants.

        Walks up from the proposed parent: reaching the category means the move
        would close a loop. ``seen`` also stops the walk on a loop that is
        already stored, so an old bad row cannot hang the next edit.
        """
        target = str(category_id)
        current: Optional[str] = str(parent_id)
        seen: Set[str] = set()
        while current and current not in seen:
            if current == target:
                raise ValueError(
                    "A category cannot be placed under itself or one of its "
                    "own subcategories"
                )
            seen.add(current)
            result = await self.db.execute(
                select(InventoryCategory.parent_category_id).where(
                    InventoryCategory.id == current,
                    InventoryCategory.organization_id == str(organization_id),
                )
            )
            parent = result.scalar_one_or_none()
            current = str(parent) if parent else None

    async def update_category(
        self,
        category_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Tuple[Optional[InventoryCategory], Optional[str]]:
        """Update an inventory category"""
        try:
            category = await self.get_category_by_id(category_id, organization_id)
            if not category:
                return None, "Category not found"

            # Rename "metadata" → "extra_data" (DB column name)
            if "metadata" in update_data:
                update_data["extra_data"] = update_data.pop("metadata")

            # INV-4 (XC-1): a re-pointed parent must be in the caller's org.
            if "parent_category_id" in update_data:
                await assert_in_org(
                    self.db,
                    InventoryCategory,
                    update_data.get("parent_category_id"),
                    organization_id,
                    allow_none=True,
                    label="parent category",
                )
                if update_data.get("parent_category_id"):
                    await self._assert_not_under_itself(
                        category.id,
                        update_data["parent_category_id"],
                        organization_id,
                    )

            # Checked only when the edit moves the category onto a name it did
            # not already hold — a rename, a new parent, a change of domain, or
            # reactivation. The edit form resends the unchanged name on every
            # save, and a duplicate stored before this rule must stay editable
            # (owner decision 2026-11-01: grandfather existing duplicates).
            new_name = update_data.get("name") or category.name
            new_parent = update_data.get(
                "parent_category_id", category.parent_category_id
            )
            new_type = update_data.get("item_type") or category.item_type
            new_active = (
                update_data["active"]
                if update_data.get("active") is not None
                else category.active
            )
            moved = self._category_sibling_key(
                new_name, new_parent, new_type
            ) != self._category_sibling_key(
                category.name, category.parent_category_id, category.item_type
            )
            if new_active and (moved or not category.active):
                await self._assert_category_name_free(
                    organization_id,
                    new_name,
                    new_parent,
                    new_type,
                    exclude_id=category.id,
                )

            apply_updates(category, update_data, skip={"id", "organization_id"})

            await self.db.commit()
            await self.db.refresh(category)
            return category, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def delete_category(
        self, category_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Soft-delete (deactivate) a category.

        Blocked while active items still reference it, so deleting a category
        can't orphan live inventory.
        """
        try:
            category = await self.get_category_by_id(category_id, organization_id)
            if not category:
                return False, "Category not found"

            count_result = await self.db.execute(
                select(func.count(InventoryItem.id)).where(
                    InventoryItem.category_id == str(category_id),
                    InventoryItem.organization_id == str(organization_id),
                    InventoryItem.is_findable,
                )
            )
            if count_result.scalar():
                return (
                    False,
                    "Cannot delete: category still has active items. "
                    "Reassign or retire them first.",
                )

            child_count = await self.db.scalar(
                select(func.count(InventoryCategory.id)).where(
                    InventoryCategory.parent_category_id == str(category_id),
                    InventoryCategory.organization_id == str(organization_id),
                    InventoryCategory.active.is_(True),
                )
            )
            if child_count:
                return (
                    False,
                    "Cannot delete: category still has active subcategories. "
                    "Move or delete them first.",
                )

            category.active = False
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    async def delete_category_permanently(
        self,
        category_id: UUID | str,
        organization_id: UUID | str,
        item_types: Iterable[ItemType],
        move_items_to: UUID | str | None = None,
    ) -> Dict[str, Any]:
        """Hard-delete a category, first moving its items to another one.

        Distinct from ``delete_category``, which only deactivates. Both ids
        must be categories of ``item_types`` in this organization: a medical
        officer deleting through this path can neither remove a uniform
        category nor move supplies into one.

        Items are moved, never left to the foreign key. The FK is ``SET NULL``,
        and a category-less item reads as gear, so deleting under it would
        silently carry every supply off the medical page. That is why a
        category that still holds items is refused unless ``move_items_to`` is
        given, and why inactive items count: a retired supply keeps its history
        under its category.

        Both category rows are locked, in id order so two deletes naming each
        other cannot deadlock, and the counts are locking reads (Pitfall #27).
        The row lock is what stops a new item or subcategory being filed under
        the category between the check and the DELETE — an INSERT must take a
        shared lock on its parent row — and the counts must be locking reads
        because the caller's preflight already opened this transaction's
        snapshot.

        Raises ``LookupError`` when either category is gone or outside the
        domain, ``CategoryHasItemsError`` when items remain with nowhere to go,
        and ``ValueError`` for any other refusal.
        """
        org_id = str(organization_id)
        source_id = str(category_id)
        target_id = str(move_items_to) if move_items_to else None
        if target_id == source_id:
            raise ValueError("Choose a different category to move the supplies to")

        domain = list(item_types)
        try:
            names: Dict[str, str] = {}
            for locked_id in sorted(i for i in (source_id, target_id) if i):
                row = (
                    await self.db.execute(
                        select(InventoryCategory.id, InventoryCategory.name)
                        .where(
                            InventoryCategory.id == locked_id,
                            InventoryCategory.organization_id == org_id,
                            InventoryCategory.item_type.in_(domain),
                        )
                        .with_for_update()
                    )
                ).first()
                if row is None:
                    raise LookupError("Category not found")
                names[locked_id] = row.name

            child_count = (
                await self.db.execute(
                    select(func.count(InventoryCategory.id))
                    .where(
                        InventoryCategory.parent_category_id == source_id,
                        InventoryCategory.organization_id == org_id,
                    )
                    .with_for_update()
                )
            ).scalar_one()
            if child_count:
                raise ValueError(
                    "This category has subcategories. "
                    "Move or delete them before deleting it."
                )

            item_count = (
                await self.db.execute(
                    select(func.count(InventoryItem.id))
                    .where(
                        InventoryItem.category_id == source_id,
                        InventoryItem.organization_id == org_id,
                    )
                    .with_for_update()
                )
            ).scalar_one()

            items_moved = 0
            if item_count:
                if target_id is None:
                    raise CategoryHasItemsError(item_count)
                move_result = await self.db.execute(
                    update(InventoryItem)
                    .where(
                        InventoryItem.category_id == source_id,
                        InventoryItem.organization_id == org_id,
                    )
                    .values(category_id=target_id)
                )
                items_moved = rows_affected(move_result)

            await self.db.execute(
                delete(InventoryCategory).where(
                    InventoryCategory.id == source_id,
                    InventoryCategory.organization_id == org_id,
                )
            )
            await self.db.commit()
        except Exception:
            await self.db.rollback()
            raise

        logger.info(
            f"Deleted category {source_id} in organization {org_id}; "
            f"moved {items_moved} item(s) to {target_id}"
        )
        return {
            "category_name": names[source_id],
            "items_moved": items_moved,
            "moved_to_name": names[target_id] if target_id else None,
        }

    # ============================================
    # Vendor Management
    # ============================================

    async def _vendor_name_taken(
        self,
        organization_id: UUID | str,
        name: str,
        exclude_vendor_id: Optional[UUID] = None,
    ) -> Optional[InventoryVendor]:
        """Return the vendor already holding this name in the org, if any.

        Matched case-insensitively: "Galls" and "galls" are the same supplier,
        and the unique constraint that backs this would otherwise let both in
        (MySQL collations aside) and leave the picker showing two of them.
        """
        query = select(InventoryVendor).where(
            InventoryVendor.organization_id == str(organization_id),
            func.lower(InventoryVendor.name) == name.strip().lower(),
        )
        if exclude_vendor_id:
            query = query.where(InventoryVendor.id != str(exclude_vendor_id))
        result = await self.db.execute(query.limit(1))
        inventory_vendor: Optional[InventoryVendor] = result.scalars().first()
        return inventory_vendor

    async def get_vendor_stats(
        self, organization_id: UUID | str, vendor_ids: List[str]
    ) -> Dict[str, Dict[str, Any]]:
        """Per-vendor catalog and purchasing totals, keyed by vendor id.

        Two grouped queries rather than three per vendor: the vendor list is
        the landing screen and renders every vendor's counts at once.
        """
        stats: Dict[str, Dict[str, Any]] = {
            vid: {
                "item_count": 0,
                "open_reorder_count": 0,
                "total_purchase_value": None,
            }
            for vid in vendor_ids
        }
        if not vendor_ids:
            return stats

        # The two figures deliberately count different rows. "Items" means what
        # is in the catalog now, matching the filtered list the count links to.
        # Money spent does not un-spend when a coat is retired, so the total
        # sums every item ever bought from the vendor, active or not. The price
        # is per unit, so a stocked item counts each unit on file: on the shelf,
        # in its lots once it has any, or issued.
        lots = (
            select(func.sum(InventoryLot.quantity))
            .where(
                InventoryLot.inventory_item_id == InventoryItem.id,
                InventoryLot.organization_id == str(organization_id),
            )
            .correlate(InventoryItem)
            .scalar_subquery()
        )
        units = case(
            (
                InventoryItem.tracking_type == TrackingType.POOL,
                func.greatest(
                    func.coalesce(lots, InventoryItem.quantity, 0)
                    + func.coalesce(InventoryItem.quantity_issued, 0),
                    1,
                ),
            ),
            else_=1,
        )
        item_rows = await self.db.execute(
            select(
                InventoryItem.vendor_id,
                func.sum(case((InventoryItem.active.is_(True), 1), else_=0)),
                func.sum(InventoryItem.purchase_price * units),
            )
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.vendor_id.in_(vendor_ids),
            )
            .group_by(InventoryItem.vendor_id)
        )
        for vendor_id, count, spend in item_rows.all():
            entry = stats.get(vendor_id) if vendor_id else None
            if entry is None:
                continue
            # SUM() comes back as Decimal on MySQL even over an integer CASE.
            # item_count is declared int on the response, and Pydantic warns
            # (rather than coercing quietly) when handed a Decimal for it.
            entry["item_count"] = int(count or 0)
            entry["total_purchase_value"] = spend

        reorder_rows = await self.db.execute(
            select(ReorderRequest.vendor_id, func.count(ReorderRequest.id))
            .where(
                ReorderRequest.organization_id == str(organization_id),
                ReorderRequest.vendor_id.in_(vendor_ids),
                ReorderRequest.status.in_(
                    [
                        ReorderStatus.PENDING,
                        ReorderStatus.APPROVED,
                        ReorderStatus.ORDERED,
                        ReorderStatus.PARTIALLY_RECEIVED,
                    ]
                ),
            )
            .group_by(ReorderRequest.vendor_id)
        )
        for vendor_id, count in reorder_rows.all():
            entry = stats.get(vendor_id) if vendor_id else None
            if entry is None:
                continue
            entry["open_reorder_count"] = count or 0

        return stats

    async def list_vendors(
        self,
        organization_id: UUID | str,
        search: Optional[str] = None,
        active_only: bool = True,
    ) -> List[InventoryVendor]:
        """List vendors for an organization, preferred ones first."""
        query = (
            select(InventoryVendor)
            .where(InventoryVendor.organization_id == str(organization_id))
            .options(selectinload(InventoryVendor.contacts))
            .order_by(InventoryVendor.is_preferred.desc(), InventoryVendor.name)
        )
        if active_only:
            query = query.where(InventoryVendor.is_active.is_(True))
        if search:
            term = like_pattern(search)
            query = query.where(
                or_(
                    InventoryVendor.name.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryVendor.account_number.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryVendor.email.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryVendor.phone.ilike(term, escape=LIKE_ESCAPE_CHAR),
                )
            )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_vendor(
        self, vendor_id: UUID | str, organization_id: UUID | str
    ) -> Optional[InventoryVendor]:
        """Get one vendor with its contacts, scoped to the caller's org."""
        result = await self.db.execute(
            select(InventoryVendor)
            .where(InventoryVendor.id == str(vendor_id))
            .where(InventoryVendor.organization_id == str(organization_id))
            .options(selectinload(InventoryVendor.contacts))
        )
        inventory_vendor: Optional[InventoryVendor] = result.scalars().first()
        return inventory_vendor

    async def create_vendor(
        self,
        organization_id: UUID | str,
        data: Dict[str, Any],
        created_by: UUID | str | None = None,
    ) -> Tuple[Optional[InventoryVendor], Optional[str]]:
        """Create a vendor, optionally with its contacts in the same call."""
        try:
            contacts = data.pop("contacts", None) or []
            name = (data.get("name") or "").strip()
            if not name:
                return None, "Vendor name is required"
            data["name"] = name

            existing = await self._vendor_name_taken(organization_id, name)
            if existing is not None:
                if not existing.is_active:
                    return None, (
                        f"'{existing.name}' already exists but is inactive. "
                        "Reactivate it instead of creating a duplicate."
                    )
                return None, f"A vendor named '{existing.name}' already exists"

            vendor = InventoryVendor(
                organization_id=str(organization_id),
                created_by=str(created_by) if created_by else None,
                **data,
            )
            self.db.add(vendor)
            await self.db.flush()

            # The first contact entered is the one to call unless the form said
            # otherwise — a vendor whose only contact is not flagged primary
            # would otherwise show none on its card.
            if contacts and not any(c.get("is_primary") for c in contacts):
                contacts[0]["is_primary"] = True
            for contact in contacts:
                self.db.add(
                    InventoryVendorContact(
                        organization_id=str(organization_id),
                        vendor_id=vendor.id,
                        **contact,
                    )
                )

            await self.db.flush()
            await self._normalize_primary_contact(vendor.id, str(organization_id))
            await self.db.commit()
            refreshed = await self.get_vendor(vendor.id, organization_id)
            return refreshed, None
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error creating vendor: {e}")
            return None, str(e)

    async def update_vendor(
        self,
        vendor_id: UUID,
        organization_id: UUID | str,
        data: Dict[str, Any],
    ) -> Tuple[Optional[InventoryVendor], Optional[str]]:
        """Update a vendor. Explicit nulls clear the field (see CLAUDE.md #1)."""
        try:
            vendor = await self.get_vendor(vendor_id, organization_id)
            if not vendor:
                return None, "Vendor not found"

            if "name" in data and data["name"] is not None:
                name = data["name"].strip()
                # INV2-47: "   " passed min_length and was saved as "".
                if not name:
                    return None, "Vendor name cannot be blank"
                clash = await self._vendor_name_taken(
                    organization_id, name, exclude_vendor_id=vendor_id
                )
                if clash is not None:
                    return None, f"A vendor named '{clash.name}' already exists"
                data["name"] = name

            apply_updates(vendor, data, skip={"id", "organization_id", "created_by"})
            await self.db.commit()
            refreshed = await self.get_vendor(vendor_id, organization_id)
            return refreshed, None
        except ValueError as e:
            await self.db.rollback()
            return None, str(e)
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error updating vendor: {e}")
            return None, str(e)

    async def deactivate_vendor(
        self, vendor_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Deactivate a vendor, keeping its purchase history intact.

        Items and reorder requests keep pointing at it: "we don't buy from them
        anymore" must not erase where a helmet in service came from.
        """
        try:
            vendor = await self.get_vendor(vendor_id, organization_id)
            if not vendor:
                return False, "Vendor not found"
            vendor.is_active = False
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error deactivating vendor: {e}")
            return False, str(e)

    async def _normalize_primary_contact(
        self,
        vendor_id: str,
        organization_id: str,
        keep_contact_id: Optional[str] = None,
    ) -> None:
        """Leave at most one primary contact on a vendor.

        ``keep_contact_id`` is the contact just flagged primary; every other
        contact on the vendor is demoted. With no id given, the flag is left
        alone unless nothing is flagged, in which case the first contact by
        name is promoted so a vendor card always has someone to call.
        """
        result = await self.db.execute(
            select(InventoryVendorContact)
            .where(InventoryVendorContact.vendor_id == vendor_id)
            .where(InventoryVendorContact.organization_id == organization_id)
            .order_by(InventoryVendorContact.name)
        )
        contacts = list(result.scalars().all())
        if not contacts:
            return

        if keep_contact_id:
            for contact in contacts:
                contact.is_primary = contact.id == keep_contact_id
            return

        flagged = [c for c in contacts if c.is_primary]
        if not flagged:
            contacts[0].is_primary = True
        elif len(flagged) > 1:
            for contact in flagged[1:]:
                contact.is_primary = False

    async def add_vendor_contact(
        self,
        vendor_id: UUID,
        organization_id: UUID | str,
        data: Dict[str, Any],
    ) -> Tuple[Optional[InventoryVendorContact], Optional[str]]:
        """Add a named contact to a vendor."""
        try:
            vendor = await self.get_vendor(vendor_id, organization_id)
            if not vendor:
                return None, "Vendor not found"

            contact = InventoryVendorContact(
                organization_id=str(organization_id),
                vendor_id=str(vendor_id),
                **data,
            )
            self.db.add(contact)
            await self.db.flush()
            await self._normalize_primary_contact(
                str(vendor_id),
                str(organization_id),
                keep_contact_id=contact.id if contact.is_primary else None,
            )
            await self.db.commit()
            await self.db.refresh(contact)
            return contact, None
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error adding vendor contact: {e}")
            return None, str(e)

    async def get_vendor_contact(
        self, contact_id: UUID, organization_id: UUID | str
    ) -> Optional[InventoryVendorContact]:
        """Get one vendor contact, scoped to the caller's org."""
        result = await self.db.execute(
            select(InventoryVendorContact)
            .where(InventoryVendorContact.id == str(contact_id))
            .where(InventoryVendorContact.organization_id == str(organization_id))
        )
        inventory_vendor_contact: Optional[InventoryVendorContact] = (
            result.scalars().first()
        )
        return inventory_vendor_contact

    async def update_vendor_contact(
        self,
        contact_id: UUID,
        organization_id: UUID | str,
        data: Dict[str, Any],
    ) -> Tuple[Optional[InventoryVendorContact], Optional[str]]:
        """Update a vendor contact."""
        try:
            contact = await self.get_vendor_contact(contact_id, organization_id)
            if not contact:
                return None, "Contact not found"

            apply_updates(contact, data, skip={"id", "organization_id", "vendor_id"})
            await self.db.flush()
            await self._normalize_primary_contact(
                contact.vendor_id,
                str(organization_id),
                keep_contact_id=contact.id if contact.is_primary else None,
            )
            await self.db.commit()
            await self.db.refresh(contact)
            return contact, None
        except ValueError as e:
            await self.db.rollback()
            return None, str(e)
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error updating vendor contact: {e}")
            return None, str(e)

    async def delete_vendor_contact(
        self, contact_id: UUID, organization_id: UUID | str
    ) -> Optional[str]:
        """Delete a vendor contact, promoting another to primary if needed."""
        try:
            contact = await self.get_vendor_contact(contact_id, organization_id)
            if not contact:
                return "Contact not found"
            vendor_id = contact.vendor_id
            await self.db.delete(contact)
            await self.db.flush()
            await self._normalize_primary_contact(vendor_id, str(organization_id))
            await self.db.commit()
            return None
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error deleting vendor contact: {e}")
            return str(e)

    # ------------------------------------------------------------------
    # Cleaning up what the free-text era left behind
    # ------------------------------------------------------------------

    @staticmethod
    def _name_key(name: Optional[str]) -> str:
        """Fold a supplier name for comparison: trimmed and case-insensitive."""
        return (name or "").strip().lower()

    async def list_unlinked_vendor_names(
        self, organization_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """Supplier names typed onto rows that were never attached to a vendor.

        These are the rows with nothing behind the name — no contact, no
        purchase history — so the screen can offer to attach them all at once
        rather than leaving someone to find them by eye.

        Grouped case-insensitively, because "Galls Inc." and "galls inc" are
        one supplier to whoever has to make the call. The first spelling seen
        is the one shown, and the rest fold into it.

        Retired items count too: attaching updates them, and the vendor's spend
        total includes them, so leaving them out here would strand historical
        purchases with no way to reach them from the screen.
        """
        org_id = str(organization_id)
        counts: Dict[str, Dict[str, Any]] = {}

        def tally(raw_name: Optional[str], field: str, count: int) -> None:
            key = self._name_key(raw_name)
            if not key:
                return
            entry = counts.setdefault(
                key,
                {"name": (raw_name or "").strip(), "item_count": 0, "reorder_count": 0},
            )
            entry[field] += count or 0

        item_rows = await self.db.execute(
            select(InventoryItem.vendor, func.count(InventoryItem.id))
            .where(
                InventoryItem.organization_id == org_id,
                InventoryItem.vendor_id.is_(None),
                InventoryItem.vendor.isnot(None),
            )
            .group_by(InventoryItem.vendor)
        )
        for name, count in item_rows.all():
            tally(name, "item_count", count)

        reorder_rows = await self.db.execute(
            select(ReorderRequest.vendor, func.count(ReorderRequest.id))
            .where(
                ReorderRequest.organization_id == org_id,
                ReorderRequest.vendor_id.is_(None),
                ReorderRequest.vendor.isnot(None),
            )
            .group_by(ReorderRequest.vendor)
        )
        for name, count in reorder_rows.all():
            tally(name, "reorder_count", count)

        # Busiest first: the name on forty items is the one worth attaching.
        return sorted(
            counts.values(),
            key=lambda e: (-(e["item_count"] + e["reorder_count"]), e["name"].lower()),
        )

    async def attach_vendor_name(
        self, vendor_id: UUID, organization_id: UUID | str, name: str
    ) -> Tuple[Optional[Dict[str, int]], Optional[str]]:
        """Point every row carrying this typed-in name at a real vendor.

        Only rows that are not already linked are touched: an item somebody
        attached to a different supplier by hand is a decision, not a leftover.
        """
        try:
            key = self._name_key(name)
            if not key:
                return None, "A supplier name is required"

            vendor = await self.get_vendor(vendor_id, organization_id)
            if not vendor:
                return None, "Vendor not found"

            org_id = str(organization_id)
            item_result = await self.db.execute(
                update(InventoryItem)
                .where(
                    InventoryItem.organization_id == org_id,
                    InventoryItem.vendor_id.is_(None),
                    func.lower(func.trim(InventoryItem.vendor)) == key,
                )
                .values(vendor_id=str(vendor_id))
            )
            reorder_result = await self.db.execute(
                update(ReorderRequest)
                .where(
                    ReorderRequest.organization_id == org_id,
                    ReorderRequest.vendor_id.is_(None),
                    func.lower(func.trim(ReorderRequest.vendor)) == key,
                )
                .values(vendor_id=str(vendor_id))
            )
            await self.db.commit()
            return (
                {
                    "items_linked": rows_affected(item_result) or 0,
                    "reorders_linked": rows_affected(reorder_result) or 0,
                },
                None,
            )
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error attaching vendor name: {e}")
            return None, str(e)

    async def merge_vendors(
        self, target_id: UUID, source_id: UUID, organization_id: UUID | str
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Fold one vendor into another: same supplier, entered twice.

        Everything that points at the source is repointed at the target — items,
        reorder requests, contacts — and the source row is then removed. It is
        removed rather than deactivated so the name is free again: a merged
        duplicate left on file keeps its name reserved by the unique
        constraint, and shows up forever under "show inactive".

        The target's own details win; nothing on it is overwritten.
        """
        try:
            if str(target_id) == str(source_id):
                return None, "A vendor cannot be merged into itself"

            org_id = str(organization_id)
            target = await self.get_vendor(target_id, organization_id)
            if not target:
                return None, "Vendor not found"
            source = await self.get_vendor(source_id, organization_id)
            if not source:
                return None, "The vendor to merge was not found"

            source_name = source.name

            item_result = await self.db.execute(
                update(InventoryItem)
                .where(
                    InventoryItem.organization_id == org_id,
                    InventoryItem.vendor_id == str(source_id),
                )
                .values(vendor_id=str(target_id))
            )
            reorder_result = await self.db.execute(
                update(ReorderRequest)
                .where(
                    ReorderRequest.organization_id == org_id,
                    ReorderRequest.vendor_id == str(source_id),
                )
                .values(vendor_id=str(target_id))
            )
            # Contacts move through the ORM, not a bulk UPDATE. `source.contacts`
            # is already loaded, and the relationship cascades delete-orphan: a
            # bulk UPDATE repoints the rows in the database but leaves them in
            # the loaded collection, so deleting the source would then cascade a
            # DELETE onto the contacts this merge just reported as moved.
            # Appending to the target re-parents each one on both sides.
            moved_contacts = list(source.contacts)
            for contact in moved_contacts:
                target.contacts.append(contact)

            await self.db.delete(source)
            await self.db.flush()
            # Both vendors may have had a primary; the target keeps one.
            await self._normalize_primary_contact(str(target_id), org_id)
            await self.db.commit()

            return (
                {
                    "items_moved": rows_affected(item_result) or 0,
                    "reorders_moved": rows_affected(reorder_result) or 0,
                    "contacts_moved": len(moved_contacts),
                    "merged_name": source_name,
                    "vendor_name": target.name,
                },
                None,
            )
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error merging vendors: {e}")
            return None, str(e)

    # ============================================
    # Item Management
    # ============================================

    async def _check_identifier_unique(
        self,
        column: Literal["serial_number", "asset_tag", "barcode"],
        label: str,
        value: Optional[str],
        organization_id: UUID | str,
        exclude_item_id: Optional[UUID] = None,
    ) -> Optional[str]:
        """Check that an item identifier is unique within the organization.

        Retired items are counted: the uq_item_org_* constraints span every
        row, so a retired item still holds its identifier. Skipping them here
        let the insert reach the constraint, which surfaced as a generic
        "unexpected error" instead of naming the clash.
        """
        if not value:
            return None
        query = select(func.count(InventoryItem.id)).where(
            InventoryItem.organization_id == str(organization_id),
            getattr(InventoryItem, column) == value,
        )
        if exclude_item_id:
            query = query.where(InventoryItem.id != str(exclude_item_id))
        result = await self.db.execute(query)
        if result.scalar():
            return f"{label} '{value}' is already in use by another item in this organization"
        return None

    async def _check_serial_number_unique(
        self,
        serial_number: str,
        organization_id: UUID | str,
        exclude_item_id: Optional[UUID] = None,
    ) -> Optional[str]:
        """Check that serial_number is unique within the organization."""
        return await self._check_identifier_unique(
            "serial_number",
            "Serial number",
            serial_number,
            organization_id,
            exclude_item_id,
        )

    # INV-4 (XC-1): client-supplied FKs on an item, other than category_id
    # (validated separately via _validate_category_requirements). Only the keys
    # present in the payload are checked, so a partial update leaves unmentioned
    # FKs untouched; each is nullable, so allow_none.
    _ITEM_FK_CHECKS = (
        ("location_id", Location, "location"),
        ("storage_area_id", StorageArea, "storage area"),
        ("variant_group_id", ItemVariantGroup, "variant group"),
        ("assigned_to_user_id", User, "assignee"),
        ("vendor_id", InventoryVendor, "vendor"),
    )

    async def _assert_item_fks_in_org(
        self, data: Dict[str, Any], organization_id: UUID | str
    ) -> None:
        for field, model, label in self._ITEM_FK_CHECKS:
            if field in data:
                await assert_in_org(
                    self.db,
                    model,
                    data.get(field),
                    organization_id,
                    allow_none=True,
                    label=label,
                )

    @staticmethod
    def _settle_style_fields(data: Dict[str, Any]) -> None:
        """Make ``style`` and ``style_attributes`` one control rather than two.

        The ten ``GarmentStyle`` values are four orthogonal axes, so a garment
        carries several. ``style_attributes`` holds the whole list and ``style``
        the derived primary, and whichever the caller supplied settles both —
        the pair cannot drift, and every reader predating the axis model (the
        list filter, the capsules, the stock matrix) keeps working untouched.

        Returns early when the payload mentions neither key. That guard is
        load-bearing on the update path: ``update_item`` dumps with
        ``exclude_unset``, so writing ``style=None`` here would turn a PATCH
        that only moves an item's location into one that also clears its style
        (CLAUDE.md pitfall #1).
        """
        from app.models.inventory import GarmentStyle

        has_attrs = "style_attributes" in data
        has_style = "style" in data
        if not (has_attrs or has_style):
            return

        if has_attrs:
            source: Optional[List[str]] = data["style_attributes"]
        else:
            raw = data["style"]
            source = [getattr(raw, "value", raw)] if raw else None

        attributes = normalize_style_attributes(source)
        # A new list object every time: plain Column(JSON) does not track
        # in-place mutation, so an edit-in-place would be a silent no-op
        # (CLAUDE.md pitfall #12).
        data["style_attributes"] = list(attributes) if attributes else None
        primary = primary_style(attributes)
        data["style"] = GarmentStyle(primary) if primary else None

    async def validate_new_item(
        self, organization_id: UUID | str, item_data: Dict[str, Any]
    ) -> Optional[str]:
        """Why ``create_item`` would refuse ``item_data``, or ``None``.

        Every check ``create_item`` makes before it writes, and nothing else:
        it reads but never changes ``item_data`` and writes nothing, so the CSV
        import's dry run (workflow review W43-5) can report exactly what the
        real import will refuse. ``create_item`` calls this first, so the two
        cannot drift apart.
        """
        try:
            date_err = (
                item_date_error(
                    item_data,
                    today=await resolve_org_today(self.db, organization_id),
                )
                if touches_item_dates(item_data)
                else None
            )
            if date_err:
                return date_err

            # Validate category requirements
            cat_err = await self._validate_category_requirements(
                item_data, organization_id
            )
            if cat_err:
                return cat_err

            # INV-4 (XC-1): location/storage/variant-group/assignee must be in-org.
            await self._assert_item_fks_in_org(item_data, organization_id)

            # Pool stock can legitimately sit at zero. A catalog row created
            # from a checklist position is a definition — "this truck carries
            # 4x4 gauze" — and says nothing about what is in the stock room
            # yet; update_item has always allowed the same value (only a
            # negative is refused). Only ``create_items_bulk`` still requires a
            # count, and deliberately: that path is somebody pasting a stock
            # list, where the number is the point.
            tracking = item_data.get("tracking_type", "individual")
            if tracking == "pool" and item_data.get("quantity", 1) < 0:
                return "Pool item quantity cannot be negative"

            # Validate serial number uniqueness within the organization
            sn_err = await self._check_serial_number_unique(
                item_data.get("serial_number", ""), organization_id
            )
            if sn_err:
                return sn_err

            for column, label in _UNIQUE_IDENTIFIERS:
                id_err = await self._check_identifier_unique(
                    column, label, item_data.get(column), organization_id
                )
                if id_err:
                    return id_err

            # Validate status/condition state
            status_val = ItemStatus(item_data.get("status", "available"))
            condition_val = ItemCondition(item_data.get("condition", "good"))
            state_err = self._validate_item_state(status_val, condition_val)
            if state_err:
                return state_err

        except ValueError as e:
            # assert_in_org's refusal; create_item reports the same text.
            return str(e)
        return None

    async def create_item(
        self,
        organization_id: UUID | str,
        item_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[InventoryItem], Optional[str]]:
        """Create a new inventory item"""
        try:
            invalid = await self.validate_new_item(organization_id, item_data)
            if invalid:
                return None, invalid

            # Initialize current_value from purchase_price so it counts in Total Value
            if "purchase_price" in item_data and "current_value" not in item_data:
                item_data["current_value"] = item_data["purchase_price"]

            # Auto-assign the next sequential barcode if none was provided.
            if not item_data.get("barcode"):
                item_data["barcode"] = await self._next_sequential_barcode(
                    organization_id
                )

            self._settle_style_fields(item_data)
            if "color" in item_data:
                item_data["color"] = canonical_color(
                    item_data["color"], await self._known_colors(organization_id)
                )

            item = InventoryItem(
                organization_id=organization_id, created_by=created_by, **item_data
            )
            note_stock_change(item, StockMovementReason.ITEM_ADDED, actor_id=created_by)
            self.db.add(item)
            await record_creation_sightings(self.db, [item], str(created_by))
            await self.db.commit()
            await self.db.refresh(item)
            return item, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    # Dimensions the items list can be grouped by, as
    # name -> (key expression, label expression, outer joins to add).
    #
    # Every join is an OUTER join and every dimension tolerates NULL: an item
    # whose category was deleted (the FK is ondelete=SET NULL), or that simply
    # has no colour recorded, must still appear -- under "Unspecified" -- not
    # vanish from a list it matches the filters for.
    @staticmethod
    def _group_spec(group_by: str):
        """Return (key, label, joins) for a grouping dimension, or None."""
        if group_by == "category":
            return (
                InventoryCategory.id,
                InventoryCategory.name,
                [
                    (
                        InventoryCategory,
                        InventoryItem.category_id == InventoryCategory.id,
                    )
                ],
            )
        if group_by == "item_type":
            # Lives on the category, not the item.
            return (
                InventoryCategory.item_type,
                InventoryCategory.item_type,
                [
                    (
                        InventoryCategory,
                        InventoryItem.category_id == InventoryCategory.id,
                    )
                ],
            )
        if group_by == "color":
            # Lower-cased, to agree with the colour FILTER, which has always
            # matched case-insensitively because the catalog collapses on
            # `color.casefold()`. Grouping on the raw column would put "Navy"
            # and "navy" in two buckets that can never be viewed together --
            # exactly the split the filter exists to avoid.
            # The label is a representative spelling from the data, not a
            # canonical one: MIN() under a case-insensitive collation treats
            # "Navy" and "navy" as equal, so which of them heads the group is
            # unspecified when the data carries both. Either is correct -- the
            # bucket and its count are what matter.
            return (
                func.lower(InventoryItem.color),
                func.min(InventoryItem.color),
                [],
            )
        if group_by == "size":
            # COALESCE, matching the size filter, which accepts a hit on
            # either column.
            #
            # CAST to text is load-bearing, not tidiness. SQLAlchemy infers a
            # COALESCE's result type from its FIRST argument, so without the
            # cast this expression is typed Enum(StandardSize) and every row is
            # fed through the enum result processor on the way back. `size` is
            # deliberately free text -- "10.5 EE", "lg" -- and any such value
            # then raises LookupError, which 500s the whole items endpoint for
            # any department stocking boots or waist measurements.
            expr = cast(
                func.coalesce(InventoryItem.standard_size, InventoryItem.size),
                String,
            )
            return (expr, expr, [])
        if group_by == "condition":
            return (InventoryItem.condition, InventoryItem.condition, [])
        if group_by == "style":
            return (InventoryItem.style, InventoryItem.style, [])
        if group_by == "location":
            # The SAME precedence the list's Location column uses
            # (frontend locLabel: storage_location, then the location's name,
            # then station). Grouping on `location_id` alone would file an item
            # tagged "Shelf B-3" under Unassigned while the cell beside it
            # plainly reads "Shelf B-3".
            location_expr = func.coalesce(
                InventoryItem.storage_location,
                Location.name,
                InventoryItem.station,
            )
            return (
                location_expr,
                location_expr,
                [(Location, InventoryItem.location_id == Location.id)],
            )
        if group_by == "vendor":
            return (
                InventoryVendor.id,
                InventoryVendor.name,
                [(InventoryVendor, InventoryItem.vendor_id == InventoryVendor.id)],
            )
        return None

    @staticmethod
    def _group_key_str(value: Any) -> Optional[str]:
        """One spelling of a group key, for both the counts and the rows.

        Enum columns come back as members, and ``str()`` on a ``(str, Enum)``
        renders "ItemCondition.GOOD", not "good" -- which would head the group
        with a Python repr AND never match the value the row carries, leaving
        every count unresolved. ``.value`` is the spelling the rest of the API
        uses.
        """
        if value is None:
            return None
        return str(getattr(value, "value", value))

    GROUPABLE = (
        "category",
        "item_type",
        "color",
        "size",
        "condition",
        "style",
        "location",
        "vendor",
    )

    # Ceiling on one member's pinned shortlist.
    #
    # Not arbitrary: the list endpoint pages at 50 rows and pinned items sort
    # first, so an unbounded shortlist would fill the whole first page and make
    # "Load More" the only route to unpinned stock -- the opposite of what
    # pinning is for.
    MAX_PINS = 25

    # Columns allowed for sort_by parameter
    _SORTABLE_COLUMNS = {
        "name": InventoryItem.name,
        "condition": InventoryItem.condition,
        "status": InventoryItem.status,
        "quantity": InventoryItem.quantity,
        "purchase_price": InventoryItem.purchase_price,
        "created_at": InventoryItem.created_at,
        "updated_at": InventoryItem.updated_at,
        "reorder_point": InventoryItem.reorder_point,
    }
    # "category" and "on_hand" are computed per query; see _sort_expression.
    _NULLS_LAST_SORTS = {"category", "reorder_point"}
    _NAME_TIEBREAK_SORTS = {"category", "on_hand", "reorder_point"}

    async def _sort_expression(
        self, sort_by: Optional[str], organization_id: UUID | str
    ) -> Any:
        """The ORDER BY expression for ``sort_by``; unknown keys sort by name.

        ``category`` orders by the category's *name*, not its id, through a
        correlated subquery rather than a join, so it cannot collide with the
        category join a ``group_by`` adds.

        ``on_hand`` orders by the number every list displays, which is not
        ``quantity`` for a lot-stocked item: once an item has any lot, its
        stock is the sum of its in-date lots and the column is no longer
        maintained (see ``_in_date_lot_totals``, whose rule this mirrors).
        Sorting by the raw column put a supply showing 40 on hand among the
        empty ones.
        """
        org = str(organization_id)
        if sort_by == "category":
            return (
                select(InventoryCategory.name)
                .where(
                    InventoryCategory.id == InventoryItem.category_id,
                    InventoryCategory.organization_id == org,
                )
                .scalar_subquery()
            )
        if sort_by == "on_hand":
            today = await resolve_org_today(self.db, org)
            lot_scope = (
                InventoryLot.inventory_item_id == InventoryItem.id,
                InventoryLot.organization_id == org,
            )
            in_date_total = (
                select(
                    func.coalesce(
                        func.sum(
                            case(
                                (
                                    self._usable_lot(org, today),
                                    InventoryLot.quantity,
                                ),
                                else_=0,
                            )
                        ),
                        0,
                    )
                )
                .where(*lot_scope)
                .scalar_subquery()
            )
            has_lots = select(InventoryLot.id).where(*lot_scope).exists()
            return case(
                (not_(self._shelf_lots_count(org)), 0),
                (has_lots, in_date_total),
                else_=func.coalesce(InventoryItem.quantity, 0),
            )
        return self._SORTABLE_COLUMNS.get(sort_by or "name", InventoryItem.name)

    @staticmethod
    def _category_ids_of_type(
        organization_id: UUID | str, item_types: Set[ItemType]
    ) -> "Select":
        """Org-scoped select of category ids in the given domains.

        Org-scoped inside the subquery rather than relying on the outer
        query's filter: without it, an item could be matched against another
        organization's category of the same type.
        """
        return select(InventoryCategory.id).where(
            InventoryCategory.organization_id == str(organization_id),
            InventoryCategory.item_type.in_(list(item_types)),
        )

    @classmethod
    def _shelf_lots_count(cls, organization_id: UUID | str):
        """Filter keeping the items whose stock-room lots count.

        Everything except a medical supply kept on the apparatus only: its
        shelf is 0 in ``stock_breakdown``, so lots left over from before it was
        marked are not listed as expiring, counted in the tiles or shown as
        its next expiry either. The rows are untouched, so unmarking the
        supply brings them back. Gear ignores the flag, as it does there.
        Needs ``InventoryItem`` in the query.
        """
        return or_(
            InventoryItem.apparatus_only.is_(False),
            InventoryItem.category_id.is_(None),
            InventoryItem.category_id.not_in(
                cls._category_ids_of_type(organization_id, set(MEDICAL_ITEM_TYPES))
            ),
        )

    @staticmethod
    def _lot_not_recalled(organization_id: UUID | str):
        """Filter keeping the lots no active recall covers.

        A recall names a supply and a lot number (``InventoryLotRecall``), so
        it is matched on both, the number compared trimmed and lowercased as
        ``lot_number_key`` stores it. A lot with no number cannot be recalled.
        Needs ``InventoryLot`` in the query.
        """
        return ~(
            select(InventoryLotRecall.id)
            .where(
                InventoryLotRecall.organization_id == str(organization_id),
                InventoryLotRecall.inventory_item_id == InventoryLot.inventory_item_id,
                InventoryLotRecall.lifted_at.is_(None),
                InventoryLotRecall.lot_number_key
                == func.lower(func.trim(InventoryLot.lot_number)),
            )
            .exists()
        )

    @classmethod
    def _usable_lot(cls, organization_id: UUID | str, today: date):
        """Filter keeping the lots that are stock: in date and not recalled.

        The one definition every on-hand figure, low-stock judgement and issue
        reads, so a recalled lot cannot count in one place and not another.
        Needs ``InventoryLot`` in the query.
        """
        return and_(
            or_(
                InventoryLot.expiration_date.is_(None),
                InventoryLot.expiration_date >= today,
            ),
            cls._lot_not_recalled(organization_id),
        )

    async def recalled_lot_keys(
        self, organization_id: str, item_ids: Iterable[str]
    ) -> Set[Tuple[str, str]]:
        """``{(item_id, lot_number_key)}`` under an active recall.

        For readers that judge units in Python rather than in SQL: the lots
        deployed on an apparatus keep only a snapshot of their number, so they
        are matched here, by ``lot_key``.
        """
        ids = {str(i) for i in item_ids}
        if not ids:
            return set()
        rows = await self.db.execute(
            select(
                InventoryLotRecall.inventory_item_id,
                InventoryLotRecall.lot_number_key,
            ).where(
                InventoryLotRecall.organization_id == str(organization_id),
                InventoryLotRecall.inventory_item_id.in_(ids),
                InventoryLotRecall.lifted_at.is_(None),
            )
        )
        return {(str(item_id), key) for item_id, key in rows.all()}

    async def record_lot_recall(
        self,
        organization_id: str,
        item_id: str,
        lot_number: str,
        reason: Optional[str],
        user_id: Optional[str],
    ) -> InventoryLotRecall:
        """Record a recall of one lot number of one supply.

        The caller has already checked the supply is in the caller's org and
        domain. The supply row is locked first, so two officers recording the
        same recall at once cannot both pass the duplicate check — two active
        rows would leave the lot recalled after one of them was lifted.
        Raises ValueError for a blank number or one already under recall.
        """
        org = str(organization_id)
        key = lot_key(lot_number)
        if not key:
            raise ValueError("Enter the recalled lot number")
        await self.db.execute(
            select(InventoryItem.id)
            .where(
                InventoryItem.id == str(item_id),
                InventoryItem.organization_id == org,
            )
            .with_for_update()
        )
        existing = await self.db.scalar(
            select(InventoryLotRecall.id).where(
                InventoryLotRecall.organization_id == org,
                InventoryLotRecall.inventory_item_id == str(item_id),
                InventoryLotRecall.lot_number_key == key,
                InventoryLotRecall.lifted_at.is_(None),
            )
            # A locking read, not just under the lock: the caller has already
            # read in this transaction, so a plain SELECT would answer from the
            # snapshot taken before a concurrent recall committed (INV2-6).
            .with_for_update()
        )
        if existing:
            raise ValueError("This lot is already recalled")
        recall = InventoryLotRecall(
            organization_id=org,
            inventory_item_id=str(item_id),
            lot_number=lot_number.strip(),
            lot_number_key=key,
            reason=(reason or "").strip() or None,
            recalled_by=str(user_id) if user_id else None,
        )
        self.db.add(recall)
        await self.db.commit()
        await self.db.refresh(recall)
        return recall

    async def lift_lot_recall(
        self,
        organization_id: str,
        recall_id: str,
        note: str,
        user_id: Optional[str],
    ) -> Optional[InventoryLotRecall]:
        """Lift an active recall, with the officer's reason. None if not found.

        Locked for the same reason a recall is: two lifts at once would both
        overwrite the note. A lifted recall stays as the record of what was
        done. Raises ValueError for a blank note or one already lifted.
        """
        text = (note or "").strip()
        if not text:
            raise ValueError("Say why the recall is lifted")
        recall = await self.db.scalar(
            select(InventoryLotRecall)
            .where(
                InventoryLotRecall.id == str(recall_id),
                InventoryLotRecall.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        if recall is None:
            return None
        if recall.lifted_at is not None:
            raise ValueError("This recall has already been lifted")
        recall.lifted_at = datetime.now(timezone.utc)
        recall.lifted_by = str(user_id) if user_id else None
        recall.lift_note = text
        await self.db.commit()
        await self.db.refresh(recall)
        return recall

    async def list_lot_recalls(
        self,
        organization_id: str,
        item_types: Iterable[ItemType],
        include_lifted: bool = False,
    ) -> List[Tuple[InventoryLotRecall, str, Optional[str], int]]:
        """``(recall, item_name, item_size, units_on_shelf)``, newest first.

        Limited to supplies of ``item_types``, so a medical-only officer is
        never shown a gear recall. ``units_on_shelf`` is what still sits in
        the stock room under that number, so the list says what is left to
        pull; the trucks are counted by the caller.
        """
        org = str(organization_id)
        query = (
            select(InventoryLotRecall, InventoryItem.name, InventoryItem.size)
            .join(
                InventoryItem, InventoryItem.id == InventoryLotRecall.inventory_item_id
            )
            .where(
                InventoryLotRecall.organization_id == org,
                InventoryItem.organization_id == org,
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(org, set(item_types))
                ),
            )
            .order_by(
                InventoryLotRecall.lifted_at.is_not(None),
                InventoryLotRecall.recalled_at.desc(),
                InventoryLotRecall.id,
            )
        )
        if not include_lifted:
            query = query.where(InventoryLotRecall.lifted_at.is_(None))
        rows = (await self.db.execute(query)).all()
        if not rows:
            return []
        shelf = await self.db.execute(
            select(
                InventoryLot.inventory_item_id,
                func.lower(func.trim(InventoryLot.lot_number)),
                func.sum(InventoryLot.quantity),
            )
            .where(
                InventoryLot.organization_id == org,
                InventoryLot.inventory_item_id.in_(
                    {str(r[0].inventory_item_id) for r in rows}
                ),
                InventoryLot.quantity > 0,
            )
            .group_by(
                InventoryLot.inventory_item_id,
                func.lower(func.trim(InventoryLot.lot_number)),
            )
        )
        units = {(str(i), k): int(n or 0) for i, k, n in shelf.all() if k}
        return [
            (
                recall,
                name,
                size,
                units.get((str(recall.inventory_item_id), recall.lot_number_key), 0),
            )
            for recall, name, size in rows
        ]

    async def get_recalled_shelf_lots(
        self, organization_id: str, item_types: Optional[Iterable[ItemType]] = None
    ) -> List[Tuple[InventoryLot, str]]:
        """``(lot, item_name)`` for stocked lots under an active recall.

        Whatever their date: a recalled lot is pulled now, so the Expiring
        list shows it beside the ones expiring. Every kind of item unless
        ``item_types`` narrows it.
        """
        org = str(organization_id)
        query = (
            select(InventoryLot, InventoryItem.name)
            .join(InventoryItem, InventoryItem.id == InventoryLot.inventory_item_id)
            .where(
                InventoryLot.organization_id == org,
                InventoryItem.organization_id == org,
                InventoryItem.active.is_(True),
                InventoryLot.quantity > 0,
                self._shelf_lots_count(org),
                ~self._lot_not_recalled(org),
            )
        )
        if item_types:
            query = query.where(
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(org, set(item_types))
                )
            )
        rows = await self.db.execute(query)
        return [(lot, name) for lot, name in rows.all()]

    @classmethod
    def _outside_domains(
        cls, organization_id: UUID | str, exclude_item_types: Iterable[ItemType]
    ):
        """Filter keeping items not filed under any of ``exclude_item_types``.

        An uncategorized item has no domain, so it is not the excluded one —
        NOT IN would drop it along with the excluded rows because
        NULL NOT IN (...) is NULL, and the gear page would quietly lose every
        item nobody has filed yet.
        """
        return or_(
            InventoryItem.category_id.is_(None),
            InventoryItem.category_id.notin_(
                cls._category_ids_of_type(organization_id, set(exclude_item_types))
            ),
        )

    @classmethod
    def _item_ids_outside_domains(
        cls, organization_id: UUID | str, exclude_item_types: Iterable[ItemType]
    ) -> "Select":
        """Org-scoped select of item ids not filed under the excluded domains."""
        return select(InventoryItem.id).where(
            InventoryItem.organization_id == str(organization_id),
            cls._outside_domains(organization_id, exclude_item_types),
        )

    def _build_items_query(
        self,
        organization_id: UUID | str,
        category_id: Optional[UUID] = None,
        status: Optional[ItemStatus] = None,
        condition: Optional[ItemCondition] = None,
        item_type: Optional[ItemType] = None,
        item_types: Optional[Iterable[ItemType]] = None,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
        assigned_to: Optional[UUID] = None,
        location_id: Optional[UUID] = None,
        unassigned_location: bool = False,
        storage_area_id: Optional[UUID] = None,
        vendor_id: Optional[UUID] = None,
        search: Optional[str] = None,
        size: Optional[str] = None,
        color: Optional[str] = None,
        style: Optional[str] = None,
        active_only: bool = True,
        label_printed: Optional[bool] = None,
        item_ids: Optional[Iterable[str]] = None,
    ) -> "Select":
        """The filtered item select, with no ordering, joins or pagination.

        Extracted so ``get_items`` and ``get_item_group_counts`` cannot drift:
        a second hand-maintained copy of a seventeen-parameter WHERE clause is
        how a group header comes to disagree with the list it labels.
        """
        query = (
            select(InventoryItem)
            .where(InventoryItem.organization_id == str(organization_id))
            .options(
                selectinload(InventoryItem.category),
                selectinload(InventoryItem.assigned_to_user),
                selectinload(InventoryItem.vendor_record),
            )
        )

        if category_id:
            query = query.where(InventoryItem.category_id == str(category_id))

        # An explicit set from a caller that has already decided which rows it
        # wants (the medical page's low-stock view). Empty means none, not all.
        if item_ids is not None:
            query = query.where(InventoryItem.id.in_([str(i) for i in item_ids]))

        if status:
            query = query.where(InventoryItem.status == status)

        if condition:
            query = query.where(InventoryItem.condition == condition)

        include_types = set(item_types or ())
        if item_type:
            include_types.add(item_type)

        if include_types:
            query = query.where(
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(organization_id, include_types)
                )
            )

        if exclude_item_types:
            query = query.where(
                self._outside_domains(organization_id, exclude_item_types)
            )

        if assigned_to:
            # str(): the column is String(36) and the parameter is a UUID, so
            # the comparison bound a UUID against a char column and matched
            # nothing at all — "everything issued to this member" answered
            # "nothing" for every member. Every other id filter here already
            # casts; this one was the exception.
            query = query.where(InventoryItem.assigned_to_user_id == str(assigned_to))

        if location_id:
            query = query.where(InventoryItem.location_id == str(location_id))
        elif unassigned_location:
            # The location panel's "Unassigned" bucket is a real subset of the
            # catalog, not the absence of a filter. Without a way to say "no
            # location" the card could only clear the filter it looked like it
            # applied, so it read as selected whenever nothing was selected.
            query = query.where(InventoryItem.location_id.is_(None))

        if storage_area_id:
            query = query.where(InventoryItem.storage_area_id == str(storage_area_id))

        if vendor_id:
            query = query.where(InventoryItem.vendor_id == str(vendor_id))

        if size:
            query = query.where(
                or_(
                    InventoryItem.standard_size == size,
                    InventoryItem.size == size,
                )
            )

        if color:
            # Case-insensitive, so this agrees with the catalog, which has
            # always collapsed variants on `color.casefold()`. While they
            # disagreed the quartermaster saw "Navy" and "navy" as two rows that
            # could never be viewed together and the member saw one merged
            # variant. Unindexed either way, so nothing is lost by lower().
            query = query.where(func.lower(InventoryItem.color) == color.casefold())

        if style:
            # Both halves are load-bearing. `style_attributes` is the authority:
            # filtering by "Long Sleeve" has to find a men's long-sleeve polo,
            # whose legacy `style` column says "polo". The scalar comparison
            # covers rows the backfill never reached — `alembic upgrade head`
            # alone does not produce a working schema (CLAUDE.md pitfall #26),
            # so an installation whose column arrived through startup's column
            # repair has it present and every row NULL.
            #
            # JSON_CONTAINS is portable across both engines CI runs (MySQL 8.0
            # and MariaDB 10.11, which has had it since 10.2.3) and was verified
            # against MariaDB 10.11 before being relied on here. It also avoids
            # the trap a string match would walk into: `mens` is a substring of
            # `womens`, but the quoted JSON candidates are not. It answers NULL
            # against a NULL document rather than false, which is why the OR
            # covers those rows instead of an explicit IS NULL branch.
            query = query.where(
                or_(
                    InventoryItem.style == style,
                    func.json_contains(
                        InventoryItem.style_attributes,
                        literal(json.dumps(style)),
                    )
                    == 1,
                )
            )

        if search:
            search_term = like_pattern(search)
            query = query.where(
                or_(
                    InventoryItem.name.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.serial_number.ilike(
                        search_term, escape=LIKE_ESCAPE_CHAR
                    ),
                    InventoryItem.asset_tag.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.barcode.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.description.ilike(
                        search_term, escape=LIKE_ESCAPE_CHAR
                    ),
                    InventoryItem.manufacturer.ilike(
                        search_term, escape=LIKE_ESCAPE_CHAR
                    ),
                    InventoryItem.model_number.ilike(
                        search_term, escape=LIKE_ESCAPE_CHAR
                    ),
                    InventoryItem.size.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.color.ilike(search_term, escape=LIKE_ESCAPE_CHAR),
                )
            )

        # A lost or stolen item is outside the active set (INV2-31), so asking
        # for that status names inactive rows: this list is where an officer
        # finds one that turned up, to return it to service.
        if active_only and status not in (ItemStatus.LOST, ItemStatus.STOLEN):
            query = query.where(InventoryItem.active.is_(True))

        # None means "either"; False is the "needs a label" worklist.
        if label_printed is True:
            query = query.where(InventoryItem.label_printed_at.is_not(None))
        elif label_printed is False:
            query = query.where(InventoryItem.label_printed_at.is_(None))

        return query

    async def get_items(
        self,
        organization_id: UUID | str,
        category_id: Optional[UUID] = None,
        status: Optional[ItemStatus] = None,
        condition: Optional[ItemCondition] = None,
        item_type: Optional[ItemType] = None,
        item_types: Optional[Iterable[ItemType]] = None,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
        assigned_to: Optional[UUID] = None,
        location_id: Optional[UUID] = None,
        unassigned_location: bool = False,
        storage_area_id: Optional[UUID] = None,
        vendor_id: Optional[UUID] = None,
        search: Optional[str] = None,
        size: Optional[str] = None,
        color: Optional[str] = None,
        style: Optional[str] = None,
        active_only: bool = True,
        label_printed: Optional[bool] = None,
        sort_by: Optional[str] = None,
        sort_order: Optional[str] = None,
        pinned_for_user_id: UUID | str | None = None,
        group_by: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
        fuzzy: bool = False,
        item_ids: Optional[Iterable[str]] = None,
        sort_values: Optional[Mapping[str, Any]] = None,
    ) -> Tuple[List[InventoryItem], int]:
        """Get items with filtering, sorting, and pagination.

        ``sort_values`` orders by a figure the caller has already worked out
        per item (``{item_id: value}``), in place of ``sort_by`` — for a column
        no SQL expression here can reproduce, such as the medical page's next
        expiry across shelf and trucks. Items it leaves out sort last, then by
        name, as a blank category does.

        ``fuzzy`` hands a first-page search to ``search_items_fuzzy``, which
        appends near-name matches below the exact ones. It applies only to a
        search with no grouping on page one; anything else is the plain list,
        and sorting and pinning do not apply to a fuzzy result, which is ordered
        by how well each item matches.

        ``unassigned_location`` restricts to items filed under no location at
        all — the population the location panel labels "Unassigned". It is
        ignored when ``location_id`` names a location, since the two ask for
        disjoint sets and a request carrying both is asking for nothing.

        ``item_types`` restricts to a domain, ``exclude_item_types`` carves one
        out — that pair is what keeps the medical-supply page and the
        gear-and-uniforms page from each listing the other's stock. Both are
        applied server-side from the caller's permissions, never from a query
        parameter, so a medical-only officer cannot widen their own view.

        ``pinned_for_user_id`` hoists that member's pinned items to the front
        of the result, ahead of whatever ``sort_by`` asks for, and stamps
        ``pin_position`` on every returned row. It is the caller's own id, never
        a request parameter -- a pin list is personal, and reading someone
        else's is not a feature. A member with no pins gets an outer join that
        matches nothing and the exact ordering they had before.

        ``group_by`` names a dimension from ``GROUPABLE``. It does not change
        WHICH items come back, only their order: rows are sorted so a group's
        members are contiguous and therefore cannot be split across a page
        boundary, which is what would make a collapsed group show half its
        contents. The counts that label those groups come from
        ``get_item_group_counts``, which measures the whole filtered set --
        a header tallying only the loaded page would be worse than no header,
        since "Class A Uniform (3)" reads as a total when 40 match.
        """
        if fuzzy and search and skip == 0 and not group_by:
            return await self.search_items_fuzzy(
                organization_id,
                search,
                limit=limit,
                category_id=category_id,
                status=status,
                condition=condition,
                item_type=item_type,
                item_types=item_types,
                exclude_item_types=exclude_item_types,
                assigned_to=assigned_to,
                location_id=location_id,
                unassigned_location=unassigned_location,
                storage_area_id=storage_area_id,
                vendor_id=vendor_id,
                size=size,
                color=color,
                style=style,
                active_only=active_only,
                label_printed=label_printed,
                item_ids=item_ids,
            )

        query = self._joined_items_query(
            organization_id=organization_id,
            group=self._group_spec(group_by) if group_by else None,
            pinned_for_user_id=pinned_for_user_id,
            category_id=category_id,
            status=status,
            condition=condition,
            item_type=item_type,
            item_types=item_types,
            exclude_item_types=exclude_item_types,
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
            item_ids=item_ids,
        )

        # Get total count
        count_query = select(func.count()).select_from(query.subquery())
        total_result = await self.db.execute(count_query)
        total = total_result.scalar() or 0

        items = await self._run_items_page(
            query,
            organization_id=organization_id,
            group_by=group_by,
            pinned_for_user_id=pinned_for_user_id,
            sort_by=sort_by,
            sort_order=sort_order,
            skip=skip,
            limit=limit,
            sort_values=sort_values,
        )
        return items, total

    async def item_ids_matching(
        self, organization_id: UUID | str, **filters: Any
    ) -> List[str]:
        """Ids of every item ``get_items`` would list under ``**filters``.

        ``**filters`` are ``_build_items_query``'s. For a caller that has to
        work a figure out over the whole filtered set before it can order a
        page of it (see ``sort_values``).
        """
        criteria = self._build_items_query(
            organization_id=organization_id, **filters
        ).whereclause
        if criteria is None:
            # As in search_items_fuzzy: without the builder's organization
            # scope this would read every tenant's ids.
            raise RuntimeError("Item id lookup has no organization scope")
        rows = await self.db.execute(select(InventoryItem.id).where(criteria))
        return [str(i) for i in rows.scalars().all()]

    async def search_items_fuzzy(
        self,
        organization_id: UUID | str,
        search: str,
        limit: int = 20,
        **filters: Any,
    ) -> Tuple[List[InventoryItem], int]:
        """``get_items`` for a person who is looking a name up, not typing it exactly.

        The substring matches ``get_items`` already finds come first, in the
        order it returns them, so turning this on can only add results below
        today's, never reorder or drop them. When that leaves room under
        ``limit``, items whose *name* — or "also called" names — merely
        resemble the search fill the rest, best match first: plurals,
        "4 x 4" for "4x4", a near-spelling, "BVM" for "Bag Valve Mask". Only
        names are compared; a manufacturer's or description's wording is not.

        ``**filters`` are ``_build_items_query``'s, and are applied to both
        halves, so the domain a caller is pinned to (medical or gear) bounds
        the fuzzy results exactly as it bounds the exact ones. Always the first
        page: ``total`` is the number returned and not a count of everything
        that might resemble the search, because "resembles" has no natural
        edge to count to.
        """
        exact, total = await self.get_items(
            organization_id=organization_id,
            search=search,
            skip=0,
            limit=limit,
            **filters,
        )
        room = limit - len(exact)
        if room <= 0:
            return exact, total

        criteria = self._build_items_query(
            organization_id=organization_id, search=None, **filters
        ).whereclause
        if criteria is None:
            # The builder always scopes to the organization. If that ever stops
            # being true, a scan on its criteria would read every tenant's
            # names, so refuse rather than run it.
            raise RuntimeError("Fuzzy item search has no organization scope")
        rows = (
            await self.db.execute(
                select(InventoryItem.id, InventoryItem.name, InventoryItem.also_called)
                .where(criteria)
                .order_by(InventoryItem.name)
                .limit(_FUZZY_CANDIDATE_CAP)
            )
        ).all()
        if len(rows) >= _FUZZY_CANDIDATE_CAP:
            logger.warning(
                f"Fuzzy item search scanned the {_FUZZY_CANDIDATE_CAP} item cap "
                f"for organization {organization_id}; later names were not considered"
            )

        found = {str(item.id) for item in exact}
        ranked = best_matches(
            search,
            [
                (str(r.id), r.name, r.also_called)
                for r in rows
                if str(r.id) not in found
            ],
            limit=room,
        )
        if not ranked:
            return exact, total

        order = {str(match["id"]): rank for rank, match in enumerate(ranked)}
        fuzzy_query = self._joined_items_query(
            organization_id=organization_id,
            group=None,
            pinned_for_user_id=None,
            search=None,
            **filters,
        ).where(InventoryItem.id.in_(list(order)))
        fuzzy = await self._run_items_page(
            fuzzy_query,
            organization_id=organization_id,
            group_by=None,
            pinned_for_user_id=None,
            sort_by=None,
            sort_order=None,
            skip=0,
            limit=len(order),
        )
        fuzzy.sort(key=lambda item: order[str(item.id)])
        return exact + fuzzy, total + len(fuzzy)

    async def get_items_page(
        self,
        organization_id: UUID | str,
        *,
        sort_by: Optional[str] = None,
        sort_order: Optional[str] = None,
        pinned_for_user_id: Optional[UUID] = None,
        group_by: Optional[str] = None,
        skip: int = 0,
        limit: int = 100,
        sort_values: Optional[Mapping[str, Any]] = None,
        **filters: Any,
    ) -> List[InventoryItem]:
        """The page ``get_items`` would return, without the total it computes.

        A streaming export pages until it runs out of rows and throws the total
        away every time, so ``get_items``' COUNT over the whole filtered set is
        pure waste -- and once the export lost its row cap, waste repeated once
        per page. This shares ``_joined_items_query`` and ``_run_items_page``
        (and through them ``_build_items_query``) with ``get_items``, so the
        file an export produces cannot come to disagree with the list it was
        exported from.

        ``**filters`` are ``_build_items_query``'s, as in
        ``get_item_group_counts``.
        """
        return await self._run_items_page(
            self._joined_items_query(
                organization_id=organization_id,
                group=self._group_spec(group_by) if group_by else None,
                pinned_for_user_id=pinned_for_user_id,
                **filters,
            ),
            organization_id=organization_id,
            group_by=group_by,
            pinned_for_user_id=pinned_for_user_id,
            sort_by=sort_by,
            sort_order=sort_order,
            skip=skip,
            limit=limit,
            sort_values=sort_values,
        )

    def _joined_items_query(
        self,
        organization_id: UUID | str,
        group: Optional[Any],
        pinned_for_user_id: UUID | str | None,
        **filters: Any,
    ) -> "Select":
        """The filtered select plus the group and pin joins. No order, no page.

        Split out so the counting and non-counting entry points inherit one
        set of joins: the pin join in particular has to stay outside the count
        (see below), and a second hand-maintained copy is how that invariant
        would quietly be lost.
        """
        query = self._build_items_query(organization_id=organization_id, **filters)

        if group is not None:
            for target, onclause in group[2]:
                query = query.outerjoin(target, onclause)

        if pinned_for_user_id is not None:
            # LEFT OUTER JOIN, so an unpinned item still appears. The
            # uq_item_pin_user_item constraint makes the match at most 1:1,
            # which is what keeps this join out of the count below: a row that
            # could match twice would inflate `total` and break "Load More".
            query = query.outerjoin(
                InventoryItemPin,
                and_(
                    InventoryItemPin.item_id == InventoryItem.id,
                    InventoryItemPin.user_id == str(pinned_for_user_id),
                    InventoryItemPin.organization_id == str(organization_id),
                ),
            )

        return query

    async def _run_items_page(
        self,
        query: "Select",
        *,
        organization_id: UUID | str,
        group_by: Optional[str],
        pinned_for_user_id: UUID | str | None,
        sort_by: Optional[str],
        sort_order: Optional[str],
        skip: int,
        limit: int,
        sort_values: Optional[Mapping[str, Any]] = None,
    ) -> List[InventoryItem]:
        """Order, page, execute and decorate a query from ``_joined_items_query``."""
        group = self._group_spec(group_by) if group_by else None

        # Apply sorting
        # The id breaks ties (repeated uniforms share a name), so an offset
        # page never repeats or skips a row between calls.
        computed = sort_values is not None
        col: Any
        if sort_values:
            col = case(dict(sort_values), value=InventoryItem.id, else_=null())
        elif computed:
            # Nothing to order by: every row is "blank", so name decides.
            col = null()
        else:
            col = await self._sort_expression(sort_by, organization_id)
        order: List[Any] = []
        if pinned_for_user_id is not None:
            # Pinned rows first, in the member's own order, ahead of whatever
            # sort_by asks for. `position IS NULL` ascending is written out
            # rather than leaning on MySQL's NULLs-first default, so the
            # ordering is stated by the query instead of inherited from the
            # engine.
            order = [
                InventoryItemPin.position.is_(None),
                InventoryItemPin.position.asc(),
            ]
        if group is not None:
            # Availability first, then the group key, so every group's rows are
            # contiguous and a group cannot straddle a page boundary -- which
            # is what would make a collapsed group show half its contents.
            order += [
                case((InventoryItem.status == ItemStatus.AVAILABLE, 0), else_=1),
                group[0].is_(None),
                group[0].asc(),
            ]
        if computed or sort_by in self._NULLS_LAST_SORTS:
            # Blanks last in both directions. MySQL puts NULL first ascending,
            # so uncategorized rows and items with no reorder point would
            # otherwise head the list ahead of every real value.
            order.append(col.is_(None))
        if sort_order == "desc":
            order.append(col.desc())
        else:
            order.append(col.asc())
        if computed or sort_by in self._NAME_TIEBREAK_SORTS:
            # Many rows share a category or a count; alphabetical within each
            # reads as a list, where the id order alone reads as random.
            order.append(InventoryItem.name.asc())
        order.append(
            InventoryItem.id.desc() if sort_order == "desc" else InventoryItem.id.asc()
        )
        query = query.order_by(*order)

        query = query.offset(skip).limit(limit)
        result = await self.db.execute(query)
        items = list(result.scalars().all())

        await self._attach_lot_stock(str(organization_id), items)
        await self._attach_pin_positions(
            str(organization_id), pinned_for_user_id, items
        )
        await self._attach_group_keys(str(organization_id), group_by, items)

        return items

    async def _attach_lot_stock(
        self, organization_id: str, items: List[InventoryItem]
    ) -> None:
        """Hang ready-lot figures on each item for the response schema.

        ``quantity`` and stock lots are separate ledgers: receiving a lot does
        not touch the column, and an equipment-check swap decrements only the
        lot. A grid that shows ``quantity`` alone therefore reports a stale
        number for every consumable a department keeps as dated stock, which is
        the same disagreement the reorder alert had to be taught about.

        Transient attributes rather than mapped columns — nothing is persisted
        and no flush is triggered; they exist to be read by
        ``InventoryItemResponse``.
        """
        if not items:
            return
        totals = await self._in_date_lot_totals(
            organization_id, [item.id for item in items]
        )
        for item in items:
            item.is_lot_stocked = item.id in totals
            item.lot_stock = totals.get(item.id)

    async def get_item_group_counts(
        self,
        organization_id: UUID | str,
        group_by: str,
        **filters: Any,
    ) -> List[Dict[str, Any]]:
        """True per-(availability, group) counts over the whole filtered set.

        Deliberately not a tally of the loaded page: the items list pages at
        50 rows, so a header counting what arrived would read "Class A Uniform
        (3)" while 40 match -- which is worse than no header at all, because a
        bare number reads as a total.

        Shares ``_build_items_query`` with ``get_items`` so the same filters
        produce both, and an unknown ``group_by`` returns an empty list rather
        than raising: a grouping the UI cannot render is a missing header, not
        a failed request.
        """
        group = self._group_spec(group_by)
        if group is None:
            return []
        key_expr, label_expr, joins = group

        query = self._build_items_query(organization_id=organization_id, **filters)
        for target, onclause in joins:
            query = query.outerjoin(target, onclause)

        avail = case((InventoryItem.status == ItemStatus.AVAILABLE, 1), else_=0).label(
            "is_available"
        )
        # with_only_columns off the shared select, so every filter and join
        # above is inherited rather than restated.
        group_query = (
            query.with_only_columns(
                key_expr.label("group_key"),
                label_expr.label("group_label"),
                avail,
                func.count(InventoryItem.id).label("item_count"),
            )
            .order_by(None)
            .group_by(key_expr, avail)
        )
        rows = await self.db.execute(group_query)

        tally: Dict[Any, Dict[str, Any]] = {}
        for key, label, is_available, item_count in rows.all():
            entry = tally.setdefault(
                self._group_key_str(key),
                {
                    "key": self._group_key_str(key),
                    "label": self._group_key_str(label),
                    "available_count": 0,
                    "unavailable_count": 0,
                },
            )
            if is_available:
                entry["available_count"] = item_count
            else:
                entry["unavailable_count"] = item_count

        # NULL last: "Unspecified" is a real bucket -- an item with no colour
        # recorded is not the same as no such items -- but it is not the one
        # anybody is looking for first.
        return sorted(
            tally.values(),
            key=lambda g: (g["label"] is None, (g["label"] or "").lower()),
        )

    async def _attach_pin_positions(
        self,
        organization_id: str,
        user_id: UUID | str | None,
        items: List[InventoryItem],
    ) -> None:
        """Stamp each row with the caller's pin position, or None.

        A transient attribute rather than a mapped column, in the manner of
        ``_attach_lot_stock`` above: nothing is persisted and no flush is
        triggered, it exists to be read by ``InventoryItemResponse``.

        Done as a second pass rather than by selecting the joined column,
        because adding a column to the select turns ``result.scalars()`` into
        a row tuple and every caller of ``get_items`` would have to be taught
        about it. The lookup is one indexed query bounded by the page size.

        Every row is stamped, including the unpinned ones -- leaving the
        attribute unset would make ``getattr(item, "pin_position")`` raise
        inside the response schema for any item this member has not pinned.
        """
        for item in items:
            item.pin_position = None
        if user_id is None or not items:
            return
        result = await self.db.execute(
            select(InventoryItemPin.item_id, InventoryItemPin.position).where(
                InventoryItemPin.organization_id == organization_id,
                InventoryItemPin.user_id == str(user_id),
                InventoryItemPin.item_id.in_([item.id for item in items]),
            )
        )
        positions = {row[0]: row[1] for row in result.all()}
        for item in items:
            item.pin_position = positions.get(item.id)

    async def _attach_group_keys(
        self,
        organization_id: str,
        group_by: Optional[str],
        items: List[InventoryItem],
    ) -> None:
        """Stamp each row with the group it belongs to, or None.

        The row reports the key the SERVER grouped it under rather than
        leaving the browser to re-derive it (CLAUDE.md pitfall #29). Every
        dimension had a way to disagree: colour is keyed lower-cased, location
        follows a COALESCE the client can only reproduce if it happens to hold
        every location row (its lookup is capped at 100), item_type lives on a
        joined table, and an enum keys to its value. A header whose key does
        not match its rows shows no count at all, and the mismatch is invisible
        until somebody's list is big enough.

        A second indexed pass rather than an added select column, in the manner
        of ``_attach_lot_stock`` above: adding a column turns ``scalars()``
        into row tuples and every caller of ``get_items`` would have to be
        taught about it.
        """
        for item in items:
            item.group_key = None
        if not group_by or not items:
            return
        group = self._group_spec(group_by)
        if group is None:
            return
        key_expr, _label_expr, joins = group

        query = select(InventoryItem.id, key_expr).where(
            InventoryItem.organization_id == organization_id,
            InventoryItem.id.in_([item.id for item in items]),
        )
        for target, onclause in joins:
            query = query.outerjoin(target, onclause)
        rows = await self.db.execute(query)
        keys = {row[0]: self._group_key_str(row[1]) for row in rows.all()}
        for item in items:
            item.group_key = keys.get(item.id)

    async def list_pins(
        self, organization_id: UUID | str, user_id: UUID | str
    ) -> List[InventoryItemPin]:
        """The member's pins, front of the list first.

        A retired item's pin is left out: the list hides the item, so its pin
        could neither be removed there nor be named in a new order, and it
        would still use up one of the ``MAX_PINS`` places.
        """
        result = await self.db.execute(
            select(InventoryItemPin)
            .join(InventoryItem, InventoryItem.id == InventoryItemPin.item_id)
            .where(
                InventoryItem.active.is_(True),
                InventoryItemPin.organization_id == str(organization_id),
                InventoryItemPin.user_id == str(user_id),
            )
            .order_by(InventoryItemPin.position.asc(), InventoryItemPin.id.asc())
        )
        return list(result.scalars().all())

    async def pin_item(
        self, organization_id: UUID | str, user_id: UUID | str, item_id: UUID
    ) -> InventoryItemPin:
        """Add an item to the member's shortlist, at the end of it.

        Idempotent: re-pinning an item already pinned returns the existing row
        rather than adding a duplicate or raising. Two tabs pinning the same
        item is a normal thing for a person to do, not an error to report.

        Raises ``ValueError`` when the item is not in the caller's
        organization -- an unvalidated client-supplied foreign key would
        otherwise persist a cross-tenant reference (CLAUDE.md pitfall #14c) --
        or when the shortlist is already full.

        The pin cap is a read-then-write (CLAUDE.md pitfall #27): two
        concurrent pins of different items by the same member must not both
        read the same count, both pass the cap, and both insert. There is no
        pin row to lock until after that decision is made, so the lock has to
        be on something that already exists -- the member's own ``User`` row,
        mirroring ``push_service.py``'s push-subscription cap.
        """
        item = await self.get_item_by_id(item_id, organization_id)
        if item is None:
            raise ValueError("Item not found")

        existing = await self.db.execute(
            select(InventoryItemPin).where(
                InventoryItemPin.organization_id == str(organization_id),
                InventoryItemPin.user_id == str(user_id),
                InventoryItemPin.item_id == str(item_id),
            )
        )
        pin: InventoryItemPin | None = existing.scalar_one_or_none()
        if pin is not None:
            return pin

        await self.db.execute(
            select(User.id)
            .where(
                User.id == str(user_id),
                User.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        # INV2-48: two tabs pinning the same item both passed the check above
        # before either committed, and the second hit uq_item_pin_user_item as
        # a 500. Asked again under the lock, as a locking read for the reason
        # given below, the second finds the first's pin and returns it.
        again = await self.db.execute(
            select(InventoryItemPin)
            .where(
                InventoryItemPin.organization_id == str(organization_id),
                InventoryItemPin.user_id == str(user_id),
                InventoryItemPin.item_id == str(item_id),
            )
            .with_for_update()
        )
        pin = again.scalar_one_or_none()
        if pin is not None:
            return pin
        # A locking read, not a plain one: under REPEATABLE READ, holding the
        # User lock does not by itself refresh a snapshot taken before it was
        # acquired -- only a locking read is defined to return the latest
        # committed rows (CLAUDE.md pitfall #27).
        count_result = await self.db.execute(
            select(func.count())
            .select_from(InventoryItemPin)
            .where(
                # A subquery rather than a join, so the lock below holds the
                # member's pins and not the items other people are moving.
                InventoryItemPin.item_id.in_(
                    select(InventoryItem.id).where(
                        InventoryItem.organization_id == str(organization_id),
                        InventoryItem.active.is_(True),
                    )
                ),
                InventoryItemPin.organization_id == str(organization_id),
                InventoryItemPin.user_id == str(user_id),
            )
            .with_for_update()
        )
        pin_count = count_result.scalar_one()
        if pin_count >= self.MAX_PINS:
            raise ValueError(
                f"You can pin at most {self.MAX_PINS} items. " "Unpin something first."
            )

        pin = InventoryItemPin(
            organization_id=str(organization_id),
            user_id=str(user_id),
            item_id=str(item_id),
            position=pin_count,
        )
        self.db.add(pin)
        await self.db.commit()
        await self.db.refresh(pin)
        return pin

    async def unpin_item(
        self, organization_id: UUID | str, user_id: UUID | str, item_id: UUID
    ) -> bool:
        """Drop an item from the shortlist and close the gap it leaves.

        Positions are compacted rather than left sparse so that "move up" is
        always a swap with ``position - 1`` and never has to reason about
        holes. Returns False when there was nothing pinned to remove, which
        the endpoint reports as a 404.
        """
        result = await self.db.execute(
            select(InventoryItemPin).where(
                InventoryItemPin.organization_id == str(organization_id),
                InventoryItemPin.user_id == str(user_id),
                InventoryItemPin.item_id == str(item_id),
            )
        )
        pin = result.scalar_one_or_none()
        if pin is None:
            return False

        await self.db.execute(
            delete(InventoryItemPin).where(InventoryItemPin.id == pin.id)
        )
        remaining = await self.db.execute(
            select(InventoryItemPin)
            .where(
                InventoryItemPin.organization_id == str(organization_id),
                InventoryItemPin.user_id == str(user_id),
            )
            .order_by(InventoryItemPin.position.asc(), InventoryItemPin.id.asc())
        )
        for index, row in enumerate(remaining.scalars().all()):
            row.position = index
        await self.db.commit()
        return True

    async def reorder_pins(
        self,
        organization_id: UUID | str,
        user_id: UUID | str,
        ordered_item_ids: List[str],
    ) -> List[InventoryItemPin]:
        """Rewrite the shortlist order from a full list of item ids.

        The submitted set must match the member's current pins exactly. A
        partial list is rejected rather than applied, because the obvious
        lenient reading -- order what you were given, leave the rest -- is
        indistinguishable from a stale browser tab silently dropping a pin
        somebody added on their phone a minute ago.
        """
        pins = await self.list_pins(organization_id, user_id)
        by_item = {pin.item_id: pin for pin in pins}
        submitted = [str(item_id) for item_id in ordered_item_ids]

        if len(set(submitted)) != len(submitted):
            raise ValueError("Order contains duplicate items")
        if set(submitted) != set(by_item):
            raise ValueError(
                "Order must list exactly the items you have pinned. "
                "Refresh and try again."
            )

        for index, item_id in enumerate(submitted):
            by_item[item_id].position = index
        await self.db.commit()
        return await self.list_pins(organization_id, user_id)

    async def get_item_by_id(
        self,
        item_id: UUID | str,
        organization_id: UUID | str,
        attach_lot_stock: bool = False,
    ) -> Optional[InventoryItem]:
        """Get item by ID with all relationships.

        ``attach_lot_stock`` runs the same lot-total lookup ``get_items``
        already does for every row of a list response — off by default,
        since most callers here are write paths (``update_item``,
        ``retire_item``, assignment/checkout flows) that have no use for it
        and would otherwise pay for an unneeded query. Only a single-item
        detail response should pass ``True``: without it, an item stocked
        purely through dated lots reports its stale/zero ``quantity``
        column instead of the lot ledger's actual on-hand count.
        """
        result = await self.db.execute(
            select(InventoryItem)
            .where(InventoryItem.id == str(item_id))
            .where(InventoryItem.organization_id == str(organization_id))
            .options(
                selectinload(InventoryItem.category),
                selectinload(InventoryItem.location),
                selectinload(InventoryItem.assigned_to_user),
                selectinload(InventoryItem.vendor_record),
                selectinload(InventoryItem.checkout_records),
                selectinload(InventoryItem.maintenance_records),
                selectinload(InventoryItem.assignment_history),
            )
        )
        item: Optional[InventoryItem] = result.scalar_one_or_none()
        if item and attach_lot_stock:
            await self._attach_lot_stock(str(organization_id), [item])
        return item

    async def _get_item_locked(
        self, item_id: UUID | str, organization_id: UUID | str
    ) -> Optional[InventoryItem]:
        """Get item by ID with a row-level lock (SELECT FOR UPDATE).

        Use this instead of get_item_by_id when the caller intends to
        mutate the item's status, condition, quantity, or assignment
        fields, to prevent concurrent-modification races.

        populate_existing=True is required, not cosmetic: several callers
        (batch_return's per-scan candidate lookup, via _lookup_by_item_id /
        lookup_by_code) already loaded this same InventoryItem, unlocked,
        earlier in the same session/transaction. SQLAlchemy's identity map
        returns that cached Python object for a second SELECT on the same
        primary key and, by default, does NOT overwrite its already-loaded
        attributes with the row this locking SELECT just fetched -- even
        though the locking SELECT itself does see the latest committed data
        at the SQL level (InnoDB locking reads bypass the REPEATABLE READ
        snapshot). Without populate_existing, the lock is acquired but the
        in-memory item.quantity / quantity_issued / status / condition the
        caller then reads and mutates is the stale pre-lock copy, silently
        defeating the whole point of locking. Confirmed empirically against
        this app's own AsyncSession/model setup (SQLAlchemy 2.0.52).
        """
        result = await self.db.execute(
            select(InventoryItem)
            .where(InventoryItem.id == str(item_id))
            .where(InventoryItem.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        inventory_item: Optional[InventoryItem] = result.scalar_one_or_none()
        return inventory_item

    async def _item_has_open_holding(self, item: InventoryItem) -> bool:
        """Whether a member still holds the item: an assignment or a checkout."""
        if item.assigned_to_user_id:
            return True
        for model, open_clause in (
            (ItemAssignment, ItemAssignment.is_active.is_(True)),
            (CheckOutRecord, CheckOutRecord.is_returned.is_(False)),
        ):
            found = await self.db.execute(
                select(model.id)
                .where(
                    model.item_id == item.id,
                    model.organization_id == item.organization_id,
                    open_clause,
                )
                .limit(1)
            )
            if found.scalar_one_or_none() is not None:
                return True
        return False

    async def update_item(
        self,
        item_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
        required_item_types: Optional[Iterable[ItemType]] = None,
        updated_by: Optional[str] = None,
    ) -> Tuple[Optional[InventoryItem], Optional[str]]:
        """Update an inventory item.

        ``updated_by`` is named in the stock ledger when the count changes.

        ``required_item_types``, when given, re-validates under the item's
        lock that the item — and the category it is moving to, if any — is
        in that domain (see ``_items_in_domain_locked``). A miss reads as
        "Item not found", matching the domain routes' 404.

        ``expected_quantity`` in the payload is the count the editor loaded: a
        new ``quantity`` is refused when the stored one has moved since, or
        units issued while the form was open would come back as stock.
        """
        expected_quantity = update_data.pop("expected_quantity", None)
        try:
            # Lock the row when status, condition, or assignment changes to
            # prevent concurrent mutations from creating inconsistent state —
            # and always for a domain-scoped caller, whose recheck needs it.
            needs_lock = required_item_types is not None or bool(
                {
                    "status",
                    "condition",
                    "assigned_to_user_id",
                    "quantity",
                    "quantity_issued",
                    "tracking_type",
                }
                & update_data.keys()
            )
            if required_item_types is not None:
                types = list(required_item_types)
                if not await self._items_in_domain_locked(
                    [str(item_id)], str(organization_id), types
                ):
                    return None, "Item not found"
                if "category_id" in update_data and not await self.category_in_domain(
                    update_data["category_id"],
                    str(organization_id),
                    types,
                    for_update=True,
                ):
                    return None, "Item not found"
            if needs_lock:
                item = await self._get_item_locked(item_id, organization_id)
            else:
                item = await self.get_item_by_id(item_id, organization_id)
            if not item:
                return None, "Item not found"

            # Only the dates this update changes are checked, each against the
            # stored other half of its pair: an item saved with a bad pair
            # before the rule existed stays editable for every other field.
            date_err = (
                item_date_error(
                    update_data,
                    {
                        "purchase_date": item.purchase_date,
                        "warranty_expiration": item.warranty_expiration,
                        "last_inspection_date": item.last_inspection_date,
                        "next_inspection_due": item.next_inspection_due,
                    },
                    today=await resolve_org_today(self.db, organization_id),
                )
                if touches_item_dates(update_data)
                else None
            )
            if date_err:
                return None, date_err

            # Validate category requirements if category is changing
            if "category_id" in update_data:
                merged = {
                    **{
                        "serial_number": item.serial_number,
                        "inspection_interval_days": item.inspection_interval_days,
                    },
                    **update_data,
                }
                cat_err = await self._validate_category_requirements(
                    merged, organization_id
                )
                if cat_err:
                    return None, cat_err

            # Validate serial number uniqueness if changing
            if (
                "serial_number" in update_data
                and update_data["serial_number"] != item.serial_number
            ):
                sn_err = await self._check_serial_number_unique(
                    update_data["serial_number"],
                    organization_id,
                    exclude_item_id=item_id,
                )
                if sn_err:
                    return None, sn_err

            for column, label in _UNIQUE_IDENTIFIERS:
                if column in update_data and update_data[column] != getattr(
                    item, column
                ):
                    id_err = await self._check_identifier_unique(
                        column,
                        label,
                        update_data[column],
                        organization_id,
                        exclude_item_id=item_id,
                    )
                    if id_err:
                        return None, id_err

            if (
                expected_quantity is not None
                and "quantity" in update_data
                and item.quantity != expected_quantity
            ):
                return None, (
                    f"There are now {item.quantity} in stock, not "
                    f"{expected_quantity}. Nothing was saved. Close this form "
                    "and open it again to change the count."
                )

            # An individually tracked item is held by one member and a pool is
            # issued out in quantity; flipping the mode under a live
            # assignment or issuance leaves a record the other mode's screens
            # cannot read (a pool item "assigned" to someone, or issuances
            # against an individual one). Make the caller return it first.
            if (
                "tracking_type" in update_data
                and update_data["tracking_type"] != item.tracking_type.value
                and (
                    item.assigned_to_user_id
                    or item.status == ItemStatus.CHECKED_OUT
                    or (item.quantity_issued or 0) > 0
                )
            ):
                return (
                    None,
                    "Tracking type cannot be changed while the item is assigned, "
                    "checked out or has stock issued. Return it first.",
                )

            # Validate pool quantity constraints
            if item.tracking_type == TrackingType.POOL and "quantity" in update_data:
                new_qty = update_data["quantity"]
                # A pool item's quantity is its whole stock record, so an
                # explicit null cannot mean "clear" here; refuse it by name
                # rather than letting the comparison below raise a TypeError.
                if new_qty is None:
                    return None, "Pool item quantity is required"
                if new_qty < 0:
                    return None, "Pool item quantity cannot be negative"

            # INV2-14: an item with lots is counted from them and nothing reads
            # this column, so accepting the edit would answer "saved" and
            # change no count.
            if (
                "quantity" in update_data
                and update_data["quantity"] != item.quantity
                and await self._item_is_lot_stocked(str(item.id), str(organization_id))
            ):
                return None, (
                    "This item is counted from its stock lots. Change the "
                    "quantity on the lot instead."
                )

            # Taking an item out of active inventory is retire_item's job
            # alone, never this method's — whether requested directly
            # (`active: false`) or via the equivalent `status`/`condition`
            # pair (`{"status": "retired", "condition": "retired"}`, which
            # `_validate_item_state` otherwise allows on its own). Retirement
            # requires a locked fetch (so a concurrent assign/checkout can't
            # land between the blocker check and the commit), the same
            # blocker checks (assignment, active checkout, unreturned pool
            # issuance), `status`/`condition`/`active` set together (a
            # partial change leaves `assign_item_to_user`/`checkout_item` —
            # which gate on `status`, not `active` — free to hand the item
            # out again), and a dedicated audit event. This method has none
            # of that machinery and must not approximate it inline; nothing
            # in this codebase reactivates a retired item, so there is no
            # legitimate use of either route here to preserve.
            if (
                "active" in update_data
                or update_data.get("status") == ItemStatus.RETIRED.value
                or update_data.get("condition") == ItemCondition.RETIRED.value
            ):
                return None, _RETIRE_VIA_RETIRE_ACTION

            # The guard above only catches *entering* retirement through
            # this path; it says nothing about an already-retired item's
            # status/condition being changed to something else. Since
            # `active` isn't in update_data, that would leave `active=false`
            # while making `status` distributable again — assign_item_to_user
            # and checkout_item gate on `status`, not `active`, so the item
            # could be handed to a member while still hidden from active
            # inventory. Nothing in this codebase reactivates a retired
            # item, so there is no legitimate status/condition change to
            # allow here while the item is inactive. A lost or stolen item is
            # inactive too, but it can turn up: moving it to another status
            # makes it active again (InventoryItem._leave_active_set).
            if (
                not item.active
                and item.status not in (ItemStatus.LOST, ItemStatus.STOLEN)
                and ("status" in update_data or "condition" in update_data)
            ):
                return None, "Item is retired; status and condition cannot be changed"

            # A status only a holding can give. Set by hand it leaves an item
            # reading as lent or assigned with no loan to check in, so nothing
            # on any screen could bring it back.
            entering = update_data.get("status")
            if (
                entering in (ItemStatus.CHECKED_OUT.value, ItemStatus.ASSIGNED.value)
                and entering != item.status.value
            ):
                return None, (
                    "An item becomes assigned or checked out by giving it to a "
                    "member. Use Assign or Temporary Loan instead."
                )

            # Validate resulting state
            new_status = (
                ItemStatus(update_data["status"])
                if "status" in update_data
                else item.status
            )
            new_condition = (
                ItemCondition(update_data["condition"])
                if "condition" in update_data
                else item.condition
            )
            assigned_user = update_data.get(
                "assigned_to_user_id", item.assigned_to_user_id
            )
            # Enforce the pair rule only when this update actually changes the
            # pair. A row stored with a combination that predates the rule must
            # stay editable for every unrelated field; the migration that
            # normalizes those rows is the place that fixes them, not a 400 on
            # a location change.
            pair_changed = (new_status, new_condition) != (item.status, item.condition)
            state_err = self._validate_item_state(
                new_status,
                new_condition,
                assigned_user,
                check_combination=pair_changed,
            )
            if state_err:
                return None, state_err

            # INV2-39: an open repair or a failed inspection quarantines gear a
            # member holds without closing the holding, so "Return to service"
            # arrives here with the assignment or checkout still open. Making
            # it AVAILABLE then lets assign/checkout (which gate on status)
            # hand it to a second member, and the first holding is never
            # closed. The holding has to be closed through its own action.
            if (
                new_status == ItemStatus.AVAILABLE
                and item.status != ItemStatus.AVAILABLE
                and await self._item_has_open_holding(item)
            ):
                return None, (
                    "This item is still with a member. Check it in or "
                    "unassign it before returning it to service."
                )

            # INV-4 (XC-1): a re-pointed location/storage/variant-group/assignee
            # must be in the caller's org.
            await self._assert_item_fks_in_org(update_data, organization_id)

            self._settle_style_fields(update_data)
            if "color" in update_data:
                update_data["color"] = canonical_color(
                    update_data["color"], await self._known_colors(organization_id)
                )

            # Becoming a pool, or ceasing to be one, changes what can be issued
            # even where the number stays.
            if "quantity" in update_data or "tracking_type" in update_data:
                note_stock_change(
                    item, StockMovementReason.CORRECTED, actor_id=updated_by
                )
            apply_updates(item, update_data, skip={"id", "organization_id"})

            # Keep current_value in sync when purchase_price changes
            if "purchase_price" in update_data and "current_value" not in update_data:
                item.current_value = update_data["purchase_price"]

            await self.db.commit()
            await self.db.refresh(item)
            return item, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _deactivation_block_reason(self, item: InventoryItem) -> Optional[str]:
        """Why ``item`` cannot be retired right now, or ``None`` if it can be.

        Used only by ``retire_item``. ``update_item`` (the generic item
        PATCH) does not call this — it rejects `active`, and a `status`/
        `condition` pair of RETIRED, outright, rather than trying to
        replicate retire_item's locked/blocker-checked/status-synced/
        audited contract inline. retire_item is the only place an item can
        be taken out of active inventory.

        Both counts below are locking reads (Pitfall #27): retire_item's
        item-row lock forces a concurrent checkout/assignment to block until
        this transaction commits, but under REPEATABLE READ a *plain* SELECT
        here would still answer from this transaction's first-read snapshot
        — predating that lock — so it would not see a checkout or issuance
        the other side committed while waiting on the lock. ``FOR UPDATE``
        is what makes the read itself current, not the item lock alone.
        """
        if item.assigned_to_user_id:
            return "Cannot retire: item is currently assigned. Unassign it first."

        active_co = await self.db.execute(
            select(func.count(CheckOutRecord.id))
            .where(CheckOutRecord.item_id == str(item.id))
            .where(CheckOutRecord.is_returned.is_(False))
            .with_for_update()
        )
        if active_co.scalar():
            return "Cannot retire: item has active checkouts. Check it in first."

        # Not gated on the item's *current* tracking_type: that field is
        # editable through the generic update_item PATCH with no check
        # against outstanding holdings, so a caller could switch a pool item
        # to individual specifically to skip this check, then retire it
        # over units still checked out to a member. An ItemIssuance row
        # persists independently of whatever tracking_type the item is
        # relabeled to later, so this must too.
        active_iss = await self.db.execute(
            select(func.count(ItemIssuance.id))
            .where(ItemIssuance.item_id == str(item.id))
            .where(ItemIssuance.is_returned.is_(False))
            .with_for_update()
        )
        if active_iss.scalar():
            return "Cannot retire: item has unreturned pool issuances."

        return None

    async def retire_item(
        self,
        item_id: UUID,
        organization_id: UUID | str,
        notes: Optional[str] = None,
        required_item_types: Optional[Iterable[ItemType]] = None,
        retired_by: Optional[UUID | str] = None,
    ) -> Tuple[bool, Optional[str]]:
        """Retire an item (soft delete). Blocks if item has active checkouts or assignments.

        Locks the row before checking blockers, not just around the eventual
        write: an unlocked read here let a concurrent assign_item_to_user or
        checkout_item — both of which lock the item before committing — land
        between this method's blocker check and its own commit, so retirement
        could still go through over a now-held item using this transaction's
        stale, pre-race read.

        ``required_item_types``, when given, re-validates domain membership
        against the *locked* item's ``category_id`` rather than trusting a
        caller's own preflight check (e.g. medical_supplies.py's
        ``_require_medical_item``): a domain-scoped caller (holding
        ``inventory.manage_medical`` but not the broader ``inventory.manage``)
        that checked domain membership before this call, racing a concurrent
        reclassification, would otherwise retire an item outside the domain
        their permission grants them. Once the row is locked here, no
        concurrent write to this item's own ``category_id`` can land until
        this transaction commits -- but the category *row itself* is a
        separate object the item lock does not protect, and the caller's own
        preflight already opened this transaction's REPEATABLE READ
        snapshot, so a plain read of the category here would still answer
        from before a concurrent reclassification of the category (its
        ``item_type``, not the item's ``category_id``) commits. The
        ``category_in_domain(..., for_update=True)`` call below is what
        makes this check current rather than the item lock alone.
        """
        try:
            item = await self._get_item_locked(item_id, organization_id)
            if not item:
                return False, "Item not found"

            if required_item_types is not None and not await self.category_in_domain(
                item.category_id,
                str(organization_id),
                required_item_types,
                for_update=True,
            ):
                return False, "Item not found"

            block_reason = await self._deactivation_block_reason(item)
            if block_reason:
                return False, block_reason

            item.status = ItemStatus.RETIRED
            item.condition = ItemCondition.RETIRED
            item.active = False
            if notes:
                item.status_notes = notes

            await log_audit_event(
                db=self.db,
                event_type="inventory_item_retired",
                event_category="inventory",
                severity="warning",
                event_data={
                    "item_id": str(item_id),
                    "item_name": item.name,
                    "notes": notes,
                },
                user_id=str(retired_by) if retired_by else None,
                organization_id=str(organization_id),
            )

            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            return False, str(e)

    # ============================================
    # Assignment Management
    # ============================================

    async def assign_item_to_user(
        self,
        item_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        assigned_by: UUID | str,
        assignment_type: AssignmentType = AssignmentType.PERMANENT,
        reason: Optional[str] = None,
        expected_return_date: Optional[datetime] = None,
        *,
        commit: bool = True,
    ) -> Tuple[Optional[ItemAssignment], Optional[str]]:
        """Assign an item to a user.

        ``commit=False`` flushes instead of committing and re-raises instead of
        rolling back, for a caller that issues several items as one unit
        (``issue_kit_to_member``).
        """
        try:
            # Lock the item row to prevent concurrent modifications.
            # _get_item_locked, not an inline SELECT: a batch caller
            # (distribute_items) can load this same item unlocked first, and
            # without populate_existing this session's identity map would
            # hand back that stale, pre-lock object instead of the current
            # row (see _get_item_locked's own docstring).
            item = await self._get_item_locked(item_id, organization_id)
            if not item:
                return None, "Item not found"

            # XC-1: the target member id is client-supplied. A foreign user_id
            # would be stored on the assignment and item, then surfaced by name in
            # get_assignments (which formats assignment.user) — a cross-tenant PII
            # leak, and a notification queued to another org's member. Validate
            # the member is in-org before assigning.
            if not await is_in_org(self.db, User, user_id, organization_id):
                return None, "Member not found"

            # INV2-45: a pool row is stock, not one piece of gear. Assigning it
            # marked the whole row ASSIGNED, out of reach of the pool screens.
            if item.tracking_type == TrackingType.POOL:
                return None, _POOL_ITEM_IS_ISSUED

            # Check if item is available
            # Reassignment is a chain-of-custody transfer, never an ordinary
            # assignment.  Callers must use transfer_item_holding so the old
            # record cannot be silently closed.
            if item.status != ItemStatus.AVAILABLE:
                return None, f"Item is not available ({_status_words(item)})"

            # Create assignment record
            assignment = ItemAssignment(
                organization_id=organization_id,
                item_id=item_id,
                user_id=user_id,
                assignment_type=assignment_type,
                assigned_by=assigned_by,
                assignment_reason=reason,
                expected_return_date=expected_return_date,
                is_active=True,
            )
            self.db.add(assignment)

            # Update item
            item.assigned_to_user_id = str(user_id)
            item.assigned_date = datetime.now(timezone.utc)
            item.status = ItemStatus.ASSIGNED

            # Queue notification
            await self._queue_inventory_notification(
                organization_id,
                user_id,
                InventoryActionType.ASSIGNED,
                item,
                performed_by=assigned_by,
            )

            if not commit:
                await self.db.flush()
                return assignment, None
            await self.db.commit()
            await self.db.refresh(assignment)
            return assignment, None
        except Exception as e:
            if not commit:
                raise
            await self.db.rollback()
            return None, str(e)

    async def _lock_open_return_notices(
        self, organization_id: UUID | str, item_id: UUID | str
    ) -> List[ReturnRequest]:
        """Lock the item's open ("requested") return notices, before the item.

        W39-5: gear that comes back through a direct return must take the
        member's open notice off the queue. ``review_return_request`` locks the
        notice and then the item, so the direct paths take them in the same
        order — locking the notice after the item would let a direct return
        and a review of the same notice deadlock each other.
        """
        result = await self.db.execute(
            select(ReturnRequest)
            .where(
                ReturnRequest.organization_id == str(organization_id),
                ReturnRequest.item_id == str(item_id),
                ReturnRequest.status == ReturnRequestStatus.REQUESTED,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return list(result.scalars().all())

    @staticmethod
    def _mark_return_notices_received(
        notices: List[ReturnRequest],
        *,
        requester_id: str,
        return_type: ReturnRequestType,
        holding_id: Optional[str],
        quantity: int,
        holding_closed: bool,
        received_by: UUID | str,
        via: str,
    ) -> None:
        """Mark the member's open notice for this holding received.

        Owner decision on W39-5: "received for inspection", not completed. The
        direct return recorded its own condition on the holding; the notice
        records only that the gear came back, by which path, and how many —
        ``observed_condition`` stays empty because nobody inspected it through
        the notice. A partial pool return that brings back fewer units than the
        notice announced leaves the notice open.
        """
        holding_column = {
            ReturnRequestType.ASSIGNMENT: "assignment_id",
            ReturnRequestType.CHECKOUT: "checkout_id",
            ReturnRequestType.ISSUANCE: "issuance_id",
        }[return_type]
        now = datetime.now(timezone.utc)
        for notice in notices:
            if notice.status != ReturnRequestStatus.REQUESTED:
                continue
            if str(notice.requester_id) != str(requester_id):
                continue
            noted_type = getattr(notice.return_type, "value", notice.return_type)
            if noted_type != return_type.value:
                continue
            noted_holding = getattr(notice, holding_column)
            if noted_holding and holding_id and str(noted_holding) != str(holding_id):
                continue
            announced = notice.quantity_returning or 1
            if not holding_closed and quantity < announced:
                continue
            notice.status = ReturnRequestStatus.RECEIVED
            notice.reviewed_by = str(received_by)
            notice.reviewed_at = now
            notice.received_quantity = min(quantity, announced)
            notice.review_notes = (
                f"Received through {via}, not through this notice; "
                "not inspected here."
            )

    async def unassign_item(
        self,
        item_id: UUID,
        organization_id: UUID | str,
        returned_by: UUID | str,
        return_condition: Optional[ItemCondition] = None,
        return_notes: Optional[str] = None,
        expected_user_id: Optional[UUID] = None,
        *,
        assignment_id: Optional[UUID] = None,
        commit: bool = True,
    ) -> Tuple[bool, Optional[str]]:
        """Unassign an item from its current user.

        If *expected_user_id* is provided, the operation will fail when the
        item is assigned to a different user — preventing stale-read races
        in batch operations.

        With *assignment_id*, only that exact assignment for *expected_user_id*
        is eligible. An inactive match is a successful no-op.

        ``commit=False`` leaves the transaction open for a caller that must
        finish more work atomically with the return (a member's permanent
        delete), skips the auto-archive check that only makes sense once the
        return is committed, and re-raises instead of rolling back so the
        caller's own work is not discarded behind its back.
        """
        try:
            notices = await self._lock_open_return_notices(organization_id, item_id)
            # Lock the item row to prevent concurrent assign/unassign races
            item = await self._get_item_locked(item_id, organization_id)
            if not item:
                return False, "Item not found"

            assignment = None
            assignment_query = select(ItemAssignment).where(
                ItemAssignment.item_id == str(item_id),
                ItemAssignment.organization_id == str(organization_id),
            )
            if assignment_id is not None:
                if expected_user_id is None:
                    return False, "Expected user is required for an exact assignment"
                result = await self.db.execute(
                    assignment_query.where(
                        ItemAssignment.id == str(assignment_id),
                        ItemAssignment.user_id == str(expected_user_id),
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
                assignment = result.scalar_one_or_none()
                if assignment is None:
                    return False, "Assignment not found for the item and expected user"
                if not assignment.is_active:
                    return True, None

            if not item.assigned_to_user_id:
                return False, "Item is not currently assigned"

            if expected_user_id and str(item.assigned_to_user_id) != str(
                expected_user_id
            ):
                return False, "Item is not assigned to the expected user"

            # Capture user_id before clearing assignment (needed for auto-archive check)
            previous_user_id = str(item.assigned_to_user_id)

            if assignment_id is None:
                result = await self.db.execute(
                    assignment_query.where(ItemAssignment.is_active.is_(True))
                    .order_by(ItemAssignment.assigned_date.desc())
                    .limit(1)
                )
                assignment = result.scalar_one_or_none()

            if assignment:
                assignment.is_active = False
                assignment.returned_date = datetime.now(timezone.utc)
                assignment.returned_by = str(returned_by)
                assignment.return_condition = return_condition
                assignment.return_notes = return_notes

            self._mark_return_notices_received(
                notices,
                requester_id=previous_user_id,
                return_type=ReturnRequestType.ASSIGNMENT,
                holding_id=str(assignment.id) if assignment else None,
                quantity=1,
                holding_closed=True,
                received_by=returned_by,
                via="a direct return",
            )

            # Update item
            item.assigned_to_user_id = None
            item.assigned_date = None
            if return_condition:
                item.condition = return_condition

            # From the condition the item actually ends up with, not the one
            # supplied. Unassign is reachable from the UI with no body at all,
            # so `return_condition` is routinely None while the stored
            # condition is damaged — which wrote AVAILABLE + damaged and put a
            # damaged coat straight back in the assignable pool.
            item.status = self._status_from_condition(item.condition)

            # Queue notification
            await self._queue_inventory_notification(
                organization_id,
                previous_user_id,
                InventoryActionType.UNASSIGNED,
                item,
                performed_by=returned_by,
            )

            if not commit:
                return True, None
            await self.db.commit()

            # Check if the dropped member should be auto-archived.
            # Wrapped in try/except so a failure here doesn't mask
            # the already-committed unassign operation.
            try:
                from app.services.member_archive_service import check_and_auto_archive

                await check_and_auto_archive(
                    self.db, previous_user_id, str(organization_id)
                )
            except Exception as e:
                logger.warning(f"Auto-archive check failed after unassign: {e}")

            return True, None
        except Exception as e:
            if not commit:
                raise
            await self.db.rollback()
            return False, str(e)

    async def get_user_assignments(
        self,
        user_id: UUID,
        organization_id: UUID | str,
        active_only: bool = True,
        skip: int = 0,
        limit: int = 200,
    ) -> List[ItemAssignment]:
        """Get items assigned to a user with pagination"""
        query = (
            select(ItemAssignment)
            .where(ItemAssignment.user_id == str(user_id))
            .where(ItemAssignment.organization_id == str(organization_id))
            .options(
                selectinload(ItemAssignment.item).selectinload(InventoryItem.category),
            )
        )

        if active_only:
            query = query.where(ItemAssignment.is_active.is_(True))

        query = (
            query.order_by(ItemAssignment.assigned_date.desc())
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    # ============================================
    # Pool Item Issuance Management
    # ============================================

    async def _consume_from_lots(
        self,
        item_id: str,
        organization_id: str,
        quantity: int,
        *,
        issued_by: Optional[str] = None,
        member_id: Optional[str] = None,
    ) -> Tuple[Optional[str], Dict[str, int]]:
        """Draw *quantity* ready units from an item's stock lots, or explain why not.

        Returns ``(error, {lot_id: units taken})``. The breakdown is what the
        return path needs: a lot-stocked item's ``quantity`` column is read by
        nothing, so units credited there on return are lost, and FEFO means one
        issuance can span several lots.

        Lots are the authoritative ledger for a lot-stocked item:
        ``receive_reorder`` records incoming stock as a lot and the
        equipment-check swap consumes from one, while
        ``InventoryItem.quantity`` is maintained by neither. Issuing against
        `quantity` as well meant the same physical units could be dispensed
        twice — once to a member from the pool, once onto an apparatus — with
        neither consumer reducing the other's tally.

        First-expired-first-out, which is what a consumable actually wants:
        gauze that expires next month should leave before gauze that expires
        next year. Expired lots are skipped entirely — the swap refuses them,
        so they are not stock anyone can use.

        Each lot row is locked before its read-check-decrement, matching the
        equipment-check swap, so two concurrent issuances cannot both pass the
        stock guard on the same units (pitfall #27).
        """
        today = await resolve_org_today(self.db, organization_id)
        result = await self.db.execute(
            select(InventoryLot)
            .where(
                InventoryLot.inventory_item_id == item_id,
                InventoryLot.organization_id == organization_id,
                InventoryLot.quantity > 0,
                self._usable_lot(organization_id, today),
            )
            # NULLs last: a lot with no expiry is the least urgent to use.
            .order_by(
                InventoryLot.expiration_date.is_(None),
                InventoryLot.expiration_date,
                InventoryLot.received_date,
            )
            .with_for_update()
            # The session keeps objects across commits, so a lot an earlier
            # call in the same session loaded would otherwise come back with
            # its cached quantity while the lock saw the committed one, and the
            # decrement would be written from the cached value (INV2-5).
            .execution_options(populate_existing=True)
        )
        lots = list(result.scalars().all())
        available = sum(lot.quantity or 0 for lot in lots)
        if available < quantity:
            return (
                f"Insufficient stock: {available} available, {quantity} requested",
                {},
            )

        remaining = quantity
        taken: Dict[str, int] = {}
        for lot in lots:
            if remaining <= 0:
                break
            take = min(lot.quantity or 0, remaining)
            if take <= 0:
                continue
            note_stock_change(
                lot,
                StockMovementReason.ISSUED,
                actor_id=issued_by,
                member_id=member_id,
            )
            lot.quantity -= take
            taken[str(lot.id)] = take
            remaining -= take
        return None, taken

    async def _item_is_lot_stocked(self, item_id: str, organization_id: str) -> bool:
        """Whether this item's stock lives in lots rather than in `quantity`.

        Any lot at all, not just an in-date one: the question is which ledger
        the readers consult, and `_in_date_lot_totals` treats an item with an
        expired lot as lot-stocked too. Answering it from in-date lots alone
        would send a return into a column nothing reads whenever the shelf
        happened to be empty.
        """
        result = await self.db.execute(
            select(InventoryLot.id)
            .where(
                InventoryLot.inventory_item_id == item_id,
                InventoryLot.organization_id == organization_id,
            )
            .limit(1)
        )
        return result.scalar_one_or_none() is not None

    def _restore_without_allocations(
        self,
        item_id: str,
        organization_id: str,
        quantity: int,
        returned_by: str,
        member_id: Optional[str] = None,
    ) -> None:
        """Return units whose source lot was never recorded.

        An issuance that went out before ``lot_allocations`` existed has it
        NULL, and the migration deliberately leaves those rows alone — it
        cannot know which lots they drew from. But the item is on the lot
        ledger, so the units must not go back into ``quantity``, which nothing
        reads for such an item. They land undated, exactly as an opening
        balance does.

        Not a carry-forward site despite creating a lot: this branch runs only
        when the item is *already* lot-stocked, so its ``quantity`` holds a
        stale residue rather than shelf stock, and turning that into a lot
        would invent units. See tests/test_lot_ledger_carry_forward.py.
        """
        lot = InventoryLot(
            organization_id=organization_id,
            inventory_item_id=item_id,
            created_by=returned_by,
            quantity=quantity,
            notes="Returned stock; original lot not recorded.",
        )
        note_stock_change(
            lot,
            StockMovementReason.RETURNED,
            actor_id=returned_by,
            member_id=member_id,
        )
        self.db.add(lot)

    async def _return_units_to_stock(
        self,
        issuance,
        item,
        organization_id: str,
        quantity: int,
        return_condition,
        returned_by: str,
    ) -> None:
        """Put returned units back where this item's readers will look for them.

        Shared by both return paths — the direct one and the quartermaster's
        review of a member's return request — because they are the same
        decision made on two screens, and they had already drifted: the review
        path credited ``item.quantity`` unconditionally, which for a
        lot-stocked item is a column no reader consults, so approving a return
        recorded it as received, reduced ``quantity_issued``, and left the
        units missing from on-hand stock.

        Unserviceable units do not rejoin ready stock. A lot carries no
        condition of its own, so crediting a damaged return back to the lot it
        came from puts it at the front of the FEFO queue with a lot number and
        an expiry — issuable again, and swappable onto an apparatus during a
        check. The issuance row keeps the return and its condition, which is
        the record; the units are written off the issuable balance rather than
        being quietly re-offered.

        ``lot_allocations`` is left alone in that case: it says how many units
        are still owed back to which lots, and a written-off unit is never
        coming back. A later return of the serviceable remainder repays only
        itself, because each pass repays at most what it returns.
        """
        if _enum_member(return_condition) in _UNISSUABLE_CONDITIONS:
            write_off = (
                f"{counted(quantity, 'unit')} written off on return: not serviceable"
            )
            issuance.return_notes = (
                (issuance.return_notes or "") + "\n" + write_off
            ).strip()
        elif issuance.lot_allocations:
            # Back to the ledger it came out of. Crediting `quantity` for an
            # item whose stock lives in lots puts the units in a column no
            # reader consults — issuance, low-stock and the checklist swap all
            # go to the lots — so returned gear simply disappeared from
            # available stock, permanently.
            await self._restore_to_lots(
                issuance, organization_id, quantity, returned_by=returned_by
            )
        elif await self._item_is_lot_stocked(str(item.id), organization_id):
            self._restore_without_allocations(
                str(item.id),
                organization_id,
                quantity,
                returned_by,
                member_id=issuance.user_id,
            )
        else:
            note_stock_change(
                item,
                StockMovementReason.RETURNED,
                actor_id=returned_by,
                member_id=issuance.user_id,
            )
            item.quantity = (item.quantity or 0) + quantity

    async def _restore_to_lots(
        self,
        issuance,
        organization_id: str,
        quantity: int,
        *,
        returned_by: Optional[str] = None,
    ) -> None:
        """Put returned units back into the lots the issuance drew them from.

        ``lot_allocations`` is decremented as it is repaid, so a sequence of
        partial returns cannot credit the same lot twice. A lot that has since
        been deleted takes its share into a fresh undated lot rather than into
        ``quantity``, which for a lot-stocked item is a column nothing reads.
        """
        # Pitfall #12: a plain JSON column does not track in-place mutation,
        # and a shallow copy would share nothing here (values are ints) but
        # would still be reassigned as an equal dict if nothing changed.
        remaining = dict(issuance.lot_allocations or {})
        owed = quantity
        repaid: Dict[str, int] = {}
        for lot_id, lent in list(remaining.items()):
            if owed <= 0:
                break
            give = min(int(lent), owed)
            if give <= 0:
                continue
            repaid[lot_id] = give
            owed -= give

        if repaid:
            result = await self.db.execute(
                select(InventoryLot)
                .where(
                    InventoryLot.id.in_(list(repaid)),
                    InventoryLot.organization_id == organization_id,
                )
                .with_for_update()
                # As in _consume_from_lots: credit the committed count, not a
                # copy this session cached before the lock (INV2-5).
                .execution_options(populate_existing=True)
            )
            by_id = {str(lot.id): lot for lot in result.scalars().all()}
            for lot_id, give in repaid.items():
                lot = by_id.get(lot_id)
                if lot is None:
                    # The lot row is gone. The units are not.
                    owed += give
                    continue
                note_stock_change(
                    lot,
                    StockMovementReason.RETURNED,
                    actor_id=returned_by,
                    member_id=issuance.user_id,
                )
                lot.quantity = (lot.quantity or 0) + give
                left = int(remaining.get(lot_id, 0)) - give
                if left > 0:
                    remaining[lot_id] = left
                else:
                    remaining.pop(lot_id, None)

        if owed > 0:
            lot = InventoryLot(
                organization_id=organization_id,
                inventory_item_id=str(issuance.item_id),
                quantity=owed,
                notes="Returned stock whose original lot no longer exists.",
            )
            note_stock_change(
                lot,
                StockMovementReason.RETURNED,
                actor_id=returned_by,
                member_id=issuance.user_id,
            )
            self.db.add(lot)

        issuance.lot_allocations = remaining or None

    async def issue_from_pool(
        self,
        item_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        issued_by: UUID | str,
        quantity: int = 1,
        reason: Optional[str] = None,
        override_allowance: bool = False,
        *,
        commit: bool = True,
        idempotency_key: Optional[str] = None,
    ) -> Tuple[Optional["ItemIssuance"], Optional[str]]:
        """Issue units from a pool-tracked item to a member.

        ``idempotency_key``: a resend with a key already used answers with the
        issuance the first one made and moves no stock (INV2-13).

        Enforces the member's per-category issuance allowance (e.g. "3 polos
        per year") unless *override_allowance* is set, which lets a
        quartermaster intentionally exceed the cap.

        ``commit=False`` behaves as on :meth:`assign_item_to_user`.
        """
        try:
            claim, prior = await self._claim_stock_request(
                organization_id, StockRequestKind.POOL_ISSUE, idempotency_key, item_id
            )
        except StockRequestKeyReusedError as e:
            return None, str(e)
        if prior is not None:
            issuance = await self._get_issuance(prior[0], organization_id)
            return issuance, None if issuance else "Issuance record not found"
        issuance, error = await self._issue_from_pool(
            item_id,
            user_id,
            organization_id,
            issued_by,
            quantity,
            reason,
            override_allowance,
            commit=commit,
            claim=claim,
        )
        if error:
            await self._release_stock_request(claim)
        return issuance, error

    async def _issue_from_pool(
        self,
        item_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        issued_by: UUID | str,
        quantity: int,
        reason: Optional[str],
        override_allowance: bool,
        *,
        commit: bool,
        claim: Optional[_StockClaim],
    ) -> Tuple[Optional["ItemIssuance"], Optional[str]]:
        try:
            # Lock the item row to prevent concurrent issuance race
            # conditions. _get_item_locked, not an inline SELECT: see
            # assign_item_to_user for why (a preloading batch caller like
            # distribute_items needs populate_existing to see this, not a
            # stale identity-map copy).
            item = await self._get_item_locked(item_id, organization_id)
            if not item:
                return None, "Item not found"

            # XC-1: validate the client-supplied member is in-org — a foreign
            # user_id is surfaced by name in the issuance and charge listings
            # (which format issuance.user). See assign_item_to_user.
            if not await is_in_org(self.db, User, user_id, organization_id):
                return None, "Member not found"

            if item.tracking_type != TrackingType.POOL:
                return (
                    None,
                    "Item is not a pool-tracked item. Use assign for individual items.",
                )

            # Status first: a lost item is inactive too, and "lost" says more.
            if item.status in _UNISSUABLE_STATUSES:
                return (
                    None,
                    f"Item is {item.status.value.replace('_', ' ')} and cannot "
                    f"be issued",
                )
            if not item.active:
                return None, "Item is retired or inactive"
            if item.condition in _UNISSUABLE_CONDITIONS:
                return (
                    None,
                    f"Item condition is {item.condition.value.replace('_', ' ')} "
                    f"and cannot be issued",
                )

            # Lots are authoritative for an item that has any, because that is
            # the ledger receiving writes and the equipment-check swap
            # consumes. Membership in the totals map is what marks an item as
            # lot-stocked, so an item whose lots have all expired reads as zero
            # ready units rather than falling back to a `quantity` column no
            # lot bookkeeping maintains. Same rule as
            # get_low_stock_items_for_alerts.
            lot_totals = await self._in_date_lot_totals(
                str(organization_id), [str(item.id)]
            )
            lot_stocked = str(item.id) in lot_totals
            # A NULL quantity is no stock on hand, not an error.
            on_hand = item.quantity or 0
            if not lot_stocked and on_hand < quantity:
                return (
                    None,
                    f"Insufficient stock: {on_hand} available, {quantity} requested",
                )

            if not override_allowance:
                allowance_error = await self._enforce_issuance_allowance(
                    user_id, item.category_id, organization_id, quantity
                )
                if allowance_error:
                    return None, allowance_error

            # Decrement whichever ledger holds this item's stock, never both.
            allocations: Dict[str, int] = {}
            if lot_stocked:
                lot_err, allocations = await self._consume_from_lots(
                    str(item.id),
                    str(organization_id),
                    quantity,
                    issued_by=str(issued_by),
                    member_id=str(user_id),
                )
                if lot_err:
                    return None, lot_err
            else:
                note_stock_change(
                    item,
                    StockMovementReason.ISSUED,
                    actor_id=issued_by,
                    member_id=user_id,
                )
                item.quantity = on_hand - quantity
            item.quantity_issued = (item.quantity_issued or 0) + quantity

            # Snapshot the replacement cost at issuance time for cost recovery
            unit_cost = (
                item.replacement_cost
                if item.replacement_cost is not None
                else item.purchase_price
            )

            # Create issuance record
            issuance = ItemIssuance(
                id=generate_uuid(),
                organization_id=organization_id,
                item_id=item_id,
                user_id=user_id,
                quantity_issued=quantity,
                issued_by=issued_by,
                issue_reason=reason,
                is_returned=False,
                unit_cost_at_issuance=unit_cost,
                # NULL rather than {} for a column-ledger issue, so the return
                # path can tell "came from lots" from "came from quantity"
                # without also having to special-case an empty dict.
                lot_allocations=allocations or None,
            )
            self.db.add(issuance)
            await self._settle_stock_request(claim, [str(issuance.id)])

            # Queue notification
            await self._queue_inventory_notification(
                organization_id,
                user_id,
                InventoryActionType.ISSUED,
                item,
                quantity=quantity,
                performed_by=issued_by,
            )

            if not commit:
                await self.db.flush()
                return issuance, None
            await self.db.commit()
            await self.db.refresh(issuance)
            return issuance, None
        except Exception as e:
            if not commit:
                raise
            await self.db.rollback()
            return None, str(e)

    async def _get_issuance(
        self, issuance_id: str, organization_id: UUID | str
    ) -> Optional[ItemIssuance]:
        return (
            await self.db.execute(
                select(ItemIssuance).where(
                    ItemIssuance.id == issuance_id,
                    ItemIssuance.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()

    async def _claim_stock_request(
        self,
        organization_id: UUID | str,
        kind: StockRequestKind,
        idempotency_key: Optional[str],
        target_id: Any = None,
    ) -> Tuple[Optional[_StockClaim], Optional[List[str]]]:
        """Take a client's key for one stock change (INV2-13).

        Returns ``(claim, None)`` when the change is to be made, or ``(None,
        ids)`` with what the first request made when this is a resend. Without
        a key, ``(None, None)``: an internal caller that cannot be resent.

        The key is inserted before anything is read, rather than looked up: two
        copies arriving together would both find nothing, and a locking lookup
        of a missing key takes a gap lock that deadlocks the insert. The second
        insert waits for the first request to commit, then is refused.
        """
        if not idempotency_key:
            return None, None
        target = str(target_id) if target_id is not None else None
        row = InventoryStockRequest(
            id=generate_uuid(),
            organization_id=str(organization_id),
            kind=kind.value,
            idempotency_key=idempotency_key,
            target_id=target,
        )
        try:
            async with self.db.begin_nested():
                self.db.add(row)
                await self.db.flush()
            return _StockClaim(id=str(row.id)), None
        except IntegrityError:
            pass
        # A locking read: this transaction's snapshot can predate the commit
        # the insert just waited for.
        first = (
            await self.db.execute(
                select(InventoryStockRequest)
                .where(
                    InventoryStockRequest.organization_id == str(organization_id),
                    InventoryStockRequest.kind == kind.value,
                    InventoryStockRequest.idempotency_key == idempotency_key,
                )
                .with_for_update()
            )
        ).scalar_one()
        if first.target_id != target or not first.result_ids:
            raise StockRequestKeyReusedError(
                "This request key was already used for a different stock change"
            )
        self.repeated_request = True
        return None, list(first.result_ids)

    async def _stock_request_made(
        self,
        organization_id: UUID | str,
        kind: StockRequestKind,
        idempotency_key: Optional[str],
    ) -> bool:
        if not idempotency_key:
            return False
        found = await self.db.scalar(
            select(InventoryStockRequest.id).where(
                InventoryStockRequest.organization_id == str(organization_id),
                InventoryStockRequest.kind == kind.value,
                InventoryStockRequest.idempotency_key == idempotency_key,
            )
        )
        return found is not None

    async def _settle_stock_request(
        self, claim: Optional[_StockClaim], result_ids: List[str]
    ) -> None:
        """Record what the change made, in the transaction that makes it."""
        if claim is not None:
            await self.db.execute(
                update(InventoryStockRequest)
                .where(InventoryStockRequest.id == claim.id)
                .values(result_ids=result_ids)
                .execution_options(synchronize_session=False)
            )

    async def _release_stock_request(self, claim: Optional[_StockClaim]) -> None:
        """Give back the key of a change that was refused, so that nothing
        committed later in this session keeps it."""
        if claim is not None:
            await self.db.execute(
                delete(InventoryStockRequest)
                .where(InventoryStockRequest.id == claim.id)
                .execution_options(synchronize_session=False)
            )

    async def return_to_pool(
        self,
        issuance_id: UUID,
        organization_id: UUID | str,
        returned_by: UUID | str,
        return_condition: Optional[ItemCondition] = None,
        return_notes: Optional[str] = None,
        quantity_returned: Optional[int] = None,
        *,
        commit: bool = True,
        idempotency_key: Optional[str] = None,
    ) -> Tuple[bool, Optional[str]]:
        """Return issued units back to the pool.

        ``commit=False`` behaves as on :meth:`unassign_item`.
        ``idempotency_key``: a resend with a key already used succeeds and
        moves no stock (INV2-13); part of an issuance stays open to return, so
        a repeat would otherwise take back units nobody handed in.
        """
        try:
            claim, prior = await self._claim_stock_request(
                organization_id,
                StockRequestKind.POOL_RETURN,
                idempotency_key,
                issuance_id,
            )
        except StockRequestKeyReusedError as e:
            return False, str(e)
        if prior is not None:
            return True, None
        success, error = await self._return_to_pool(
            issuance_id,
            organization_id,
            returned_by,
            return_condition,
            return_notes,
            quantity_returned,
            commit=commit,
            claim=claim,
        )
        if error:
            await self._release_stock_request(claim)
        return success, error

    async def _return_to_pool(
        self,
        issuance_id: UUID,
        organization_id: UUID | str,
        returned_by: UUID | str,
        return_condition: Optional[ItemCondition],
        return_notes: Optional[str],
        quantity_returned: Optional[int],
        *,
        commit: bool,
        claim: Optional[_StockClaim],
    ) -> Tuple[bool, Optional[str]]:
        try:
            # item_id is immutable on an issuance once created, so a plain,
            # unlocked read of it is safe -- it exists only to say which item
            # to lock first. review_return_request, transfer_item_holding and
            # unassign_item all lock the InventoryItem row before locking the
            # holding record; locking the ItemIssuance row first here instead
            # would put this method's lock order backwards relative to those,
            # which is a real InnoDB deadlock risk when two such methods race
            # on the same item + holding pair (one method waiting on the lock
            # the other already holds, in both directions at once).
            peek = await self.db.execute(
                select(ItemIssuance.item_id)
                .where(ItemIssuance.id == str(issuance_id))
                .where(ItemIssuance.organization_id == str(organization_id))
            )
            peek_item_id = peek.scalar_one_or_none()
            if not peek_item_id:
                return False, "Issuance record not found"

            notices = await self._lock_open_return_notices(
                organization_id, peek_item_id
            )

            # Lock the item row before modifying pool counts to prevent
            # concurrent returns from losing updates via read-modify-write
            item = await self._get_item_locked(
                UUID(str(peek_item_id)), UUID(str(organization_id))
            )
            if not item:
                return False, "Associated pool item not found"

            # Now lock and re-read the issuance itself, with the item already
            # held: two concurrent returns of the same issuance (a double-tap
            # submit, or two officers processing the same physical return)
            # must not both pass the is_returned/quantity check before either
            # commits, or the second proceeds on a stale in-memory copy and
            # double-credits item.quantity for units returned only once
            # (Pitfall #27 -- the same shape review_return_request's INV-10
            # fix closed on its own request row).
            #
            # populate_existing=True is required here specifically because
            # batch_return names this same issuance row with an earlier,
            # unlocked SELECT before delegating to this method (see its
            # comment) -- without it, this locking SELECT still acquires the
            # lock but the identity map hands back that earlier, stale
            # ItemIssuance object instead of refreshing it from the row this
            # query just fetched, so is_returned can read False even though
            # the row was returned (and committed) by another transaction
            # while this one waited on the lock. Confirmed empirically; see
            # _get_item_locked's docstring for the mechanism.
            result = await self.db.execute(
                select(ItemIssuance)
                .where(ItemIssuance.id == str(issuance_id))
                .where(ItemIssuance.organization_id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            issuance = result.scalar_one_or_none()
            if not issuance:
                return False, "Issuance record not found"

            if issuance.is_returned:
                return False, "These units have already been returned"

            qty = quantity_returned or issuance.quantity_issued
            if qty > issuance.quantity_issued:
                return (
                    False,
                    f"Cannot return {qty} units; only {issuance.quantity_issued} were issued",
                )

            # Capture user_id for auto-archive check
            issuance_user_id = str(issuance.user_id)

            await self._return_units_to_stock(
                issuance,
                item,
                str(organization_id),
                qty,
                return_condition,
                str(returned_by),
            )
            # Down either way: the member is not holding them any more.
            item.quantity_issued = max(0, (item.quantity_issued or 0) - qty)

            self._mark_return_notices_received(
                notices,
                requester_id=issuance_user_id,
                return_type=ReturnRequestType.ISSUANCE,
                holding_id=str(issuance.id),
                quantity=qty,
                holding_closed=qty >= issuance.quantity_issued,
                received_by=returned_by,
                via="a direct pool return",
            )

            # Handle partial return: reduce issuance quantity_issued and leave open
            if qty < issuance.quantity_issued:
                issuance.quantity_issued -= qty
                # Record partial return details so they aren't lost
                partial_note = f"Partial return: {counted(qty, 'unit')} returned"
                if return_condition:
                    partial_note += f" in {return_condition.value} condition"
                if return_notes:
                    partial_note += f" — {return_notes}"
                existing = issuance.return_notes or ""
                issuance.return_notes = (existing + "\n" + partial_note).strip()
                # issuance stays open (is_returned=False) for the remaining units
            else:
                # Full return
                issuance.is_returned = True
                issuance.returned_at = datetime.now(timezone.utc)
                issuance.returned_by = str(returned_by)
                issuance.return_condition = return_condition
                issuance.return_notes = _append_note(
                    issuance.return_notes, return_notes
                )

            # Queue notification
            await self._queue_inventory_notification(
                organization_id,
                issuance_user_id,
                InventoryActionType.RETURNED,
                item,
                quantity=qty,
                performed_by=returned_by,
            )

            await self._settle_stock_request(claim, [str(issuance.id)])

            if not commit:
                return True, None
            await self.db.commit()

            # Check if the dropped member should be auto-archived.
            # Wrapped in try/except so a failure here doesn't mask
            # the already-committed pool return operation.
            try:
                from app.services.member_archive_service import check_and_auto_archive

                await check_and_auto_archive(
                    self.db, issuance_user_id, str(organization_id)
                )
            except Exception as e:
                logger.warning(f"Auto-archive check failed after pool return: {e}")

            return True, None
        except Exception as e:
            if not commit:
                raise
            await self.db.rollback()
            return False, str(e)

    async def get_item_issuances(
        self,
        item_id: UUID,
        organization_id: UUID | str,
        active_only: bool = True,
        skip: int = 0,
        limit: int = 200,
    ) -> List["ItemIssuance"]:
        """Get issuance records for a pool item with pagination."""
        query = (
            select(ItemIssuance)
            .where(ItemIssuance.item_id == str(item_id))
            .where(ItemIssuance.organization_id == str(organization_id))
            .options(selectinload(ItemIssuance.user))
        )
        if active_only:
            query = query.where(ItemIssuance.is_returned.is_(False))
        query = query.order_by(ItemIssuance.issued_at.desc()).offset(skip).limit(limit)

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_user_issuances(
        self,
        user_id: UUID,
        organization_id: UUID | str,
        active_only: bool = True,
        skip: int = 0,
        limit: int = 200,
    ) -> List["ItemIssuance"]:
        """Get all active issuances for a user with pagination."""
        query = (
            select(ItemIssuance)
            .where(ItemIssuance.user_id == str(user_id))
            .where(ItemIssuance.organization_id == str(organization_id))
            .options(
                selectinload(ItemIssuance.item).selectinload(InventoryItem.category),
            )
        )
        if active_only:
            query = query.where(ItemIssuance.is_returned.is_(False))
        query = query.order_by(ItemIssuance.issued_at.desc()).offset(skip).limit(limit)

        result = await self.db.execute(query)
        return list(result.scalars().all())

    # ============================================
    # Check-Out/Check-In Management
    # ============================================

    async def checkout_item(
        self,
        item_id: UUID | str,
        user_id: UUID | str,
        organization_id: UUID | str,
        checked_out_by: UUID | str,
        expected_return_at: Optional[datetime] = None,
        reason: Optional[str] = None,
        *,
        commit: bool = True,
    ) -> Tuple[Optional[CheckOutRecord], Optional[str]]:
        """Check out an item to a user.

        ``commit=False`` behaves as on :meth:`assign_item_to_user`.
        """
        try:
            # Lock the item row to prevent concurrent checkouts.
            # _get_item_locked, not an inline SELECT: see assign_item_to_user
            # for why (a preloading batch caller like distribute_items needs
            # populate_existing to see this, not a stale identity-map copy).
            item = await self._get_item_locked(item_id, organization_id)
            if not item:
                return None, "Item not found"

            # XC-1: validate the client-supplied member is in-org — a foreign
            # user_id is surfaced by name in the checkout listing (formats
            # checkout.user). See assign_item_to_user.
            if not await is_in_org(self.db, User, user_id, organization_id):
                return None, "Member not found"

            # INV2-45: see assign_item_to_user.
            if item.tracking_type == TrackingType.POOL:
                return None, _POOL_ITEM_IS_ISSUED

            if item.status != ItemStatus.AVAILABLE:
                return (
                    None,
                    f"Item is not available for checkout ({_status_words(item)})",
                )

            # Create checkout record
            checkout = CheckOutRecord(
                organization_id=organization_id,
                item_id=item_id,
                user_id=user_id,
                checked_out_by=checked_out_by,
                expected_return_at=expected_return_at,
                checkout_reason=reason,
                checkout_condition=item.condition,
                is_returned=False,
            )
            self.db.add(checkout)

            # Update item status
            item.status = ItemStatus.CHECKED_OUT

            # Queue notification
            await self._queue_inventory_notification(
                organization_id,
                user_id,
                InventoryActionType.CHECKED_OUT,
                item,
                performed_by=checked_out_by,
            )

            if not commit:
                await self.db.flush()
                return checkout, None
            await self.db.commit()
            await self.db.refresh(checkout)
            return checkout, None
        except Exception as e:
            if not commit:
                raise
            await self.db.rollback()
            return None, str(e)

    async def checkin_item(
        self,
        checkout_id: UUID | str,
        organization_id: UUID | str,
        checked_in_by: UUID | str,
        return_condition: ItemCondition,
        damage_notes: Optional[str] = None,
        *,
        commit: bool = True,
    ) -> Tuple[bool, Optional[str]]:
        """Check in an item.

        ``commit=False`` behaves as on :meth:`unassign_item`.
        """
        try:
            # item_id is immutable on a checkout once created, so a plain,
            # unlocked read of it is safe -- it exists only to say which item
            # to lock first. review_return_request, transfer_item_holding and
            # unassign_item all lock the InventoryItem row before locking the
            # holding record; locking the CheckOutRecord row first here
            # instead would put this method's lock order backwards relative
            # to those, which is a real InnoDB deadlock risk when two such
            # methods race on the same item + holding pair (one method
            # waiting on the lock the other already holds, in both
            # directions at once).
            peek = await self.db.execute(
                select(CheckOutRecord.item_id)
                .where(CheckOutRecord.id == str(checkout_id))
                .where(CheckOutRecord.organization_id == str(organization_id))
            )
            peek_item_id = peek.scalar_one_or_none()
            if not peek_item_id:
                return False, "Checkout record not found"

            notices = await self._lock_open_return_notices(
                organization_id, peek_item_id
            )

            # Lock the item row before mutating status/condition to prevent
            # concurrent checkout/checkin from creating inconsistent state
            item = await self._get_item_locked(UUID(str(peek_item_id)), organization_id)
            if not item:
                return False, "Associated item not found"

            # Now lock and re-read the checkout itself, with the item already
            # held: two concurrent check-ins of the same checkout (a
            # double-tap submit, or two officers processing the same
            # physical return) must not both pass the is_returned check
            # before either commits, or the second silently re-records a
            # check-in -- with its own condition and damage_notes -- over
            # the first's already-committed result instead of being
            # rejected (Pitfall #27, same shape as return_to_pool's
            # INV-10-style fix).
            #
            # populate_existing=True is required here specifically because
            # batch_return names this same checkout row with an earlier,
            # unlocked SELECT before delegating to this method (see its
            # comment) -- without it, this locking SELECT still acquires the
            # lock but the identity map hands back that earlier, stale
            # CheckOutRecord object instead of refreshing it from the row
            # this query just fetched, so is_returned can read False even
            # though the row was checked in (and committed) by another
            # transaction while this one waited on the lock. Confirmed
            # empirically; see _get_item_locked's docstring for the
            # mechanism.
            result = await self.db.execute(
                select(CheckOutRecord)
                .where(CheckOutRecord.id == str(checkout_id))
                .where(CheckOutRecord.organization_id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            checkout = result.scalar_one_or_none()
            if not checkout:
                return False, "Checkout record not found"

            if checkout.is_returned:
                return False, "Item already checked in"

            # Capture user_id before marking returned (needed for auto-archive check)
            checkout_user_id = str(checkout.user_id)

            # Update checkout record
            checkout.checked_in_at = datetime.now(timezone.utc)
            checkout.checked_in_by = str(checked_in_by)
            checkout.return_condition = return_condition
            checkout.damage_notes = damage_notes
            checkout.is_returned = True
            checkout.is_overdue = False

            self._mark_return_notices_received(
                notices,
                requester_id=checkout_user_id,
                return_type=ReturnRequestType.CHECKOUT,
                holding_id=str(checkout.id),
                quantity=1,
                holding_closed=True,
                received_by=checked_in_by,
                via="a check-in",
            )

            item.condition = return_condition

            item.status = self._status_from_condition(item.condition)

            # Queue notification
            await self._queue_inventory_notification(
                organization_id,
                checkout_user_id,
                InventoryActionType.CHECKED_IN,
                item,
                performed_by=checked_in_by,
            )

            if not commit:
                return True, None
            await self.db.commit()

            # Check if the dropped member should be auto-archived.
            # Wrapped in try/except so a failure here doesn't mask
            # the already-committed checkin operation.
            try:
                from app.services.member_archive_service import check_and_auto_archive

                await check_and_auto_archive(
                    self.db, checkout_user_id, str(organization_id)
                )
            except Exception as e:
                logger.warning(f"Auto-archive check failed after checkin: {e}")

            return True, None
        except Exception as e:
            if not commit:
                raise
            await self.db.rollback()
            return False, str(e)

    async def get_active_checkouts(
        self,
        organization_id: UUID | str,
        user_id: Optional[UUID] = None,
        skip: int = 0,
        limit: int = 200,
    ) -> List[CheckOutRecord]:
        """Get active (not returned) checkouts with pagination"""
        query = (
            select(CheckOutRecord)
            .where(CheckOutRecord.organization_id == str(organization_id))
            .where(CheckOutRecord.is_returned.is_(False))
            .options(
                selectinload(CheckOutRecord.item),
                selectinload(CheckOutRecord.user),
            )
        )

        if user_id:
            query = query.where(CheckOutRecord.user_id == str(user_id))

        query = (
            query.order_by(CheckOutRecord.checked_out_at.desc())
            .offset(skip)
            .limit(limit)
        )

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def count_checkouts(
        self,
        organization_id: UUID | str,
        user_id: Optional[UUID] = None,
        overdue_only: bool = False,
    ) -> int:
        """How many open checkouts there are across every page of the list."""
        query = select(func.count(CheckOutRecord.id)).where(
            CheckOutRecord.organization_id == str(organization_id),
            (
                overdue_checkout_clause(datetime.now(timezone.utc))
                if overdue_only
                else CheckOutRecord.is_returned.is_(False)
            ),
        )
        if user_id:
            query = query.where(CheckOutRecord.user_id == str(user_id))
        return int(await self.db.scalar(query) or 0)

    async def get_overdue_checkouts(
        self,
        organization_id: UUID | str,
        skip: int = 0,
        limit: int = 200,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
    ) -> List[CheckOutRecord]:
        """Get all overdue checkouts with pagination.

        Computes overdue status at read time using the expected_return_at
        date instead of performing a bulk UPDATE on every call.
        ``exclude_item_types`` carves a domain out, as it does in
        :meth:`get_items`.
        """
        now = datetime.now(timezone.utc)

        query = select(CheckOutRecord).where(
            CheckOutRecord.organization_id == str(organization_id),
            overdue_checkout_clause(now),
        )
        if exclude_item_types:
            query = query.where(
                CheckOutRecord.item_id.in_(
                    self._item_ids_outside_domains(organization_id, exclude_item_types)
                )
            )
        result = await self.db.execute(
            query.options(
                selectinload(CheckOutRecord.item),
                selectinload(CheckOutRecord.user),
            )
            # The id breaks ties between checkouts due at one instant, so an
            # offset page never repeats or skips one.
            .order_by(CheckOutRecord.expected_return_at, CheckOutRecord.id)
            .offset(skip)
            .limit(limit)
        )
        return list(result.scalars().all())

    @staticmethod
    def checkout_is_overdue(record: CheckOutRecord) -> bool:
        """Whether *record* is past its due date, decided at read time.

        ``CheckOutRecord.is_overdue`` is a stored column that only
        :meth:`mark_overdue_checkouts` writes, from a daily scheduled task.
        Between a checkout falling due and that task's next run the column
        still reads ``False`` — while :meth:`get_overdue_checkouts` compares
        ``expected_return_at`` live, so the same loan appeared under the
        Overdue tab and wore a green "Active" badge on the Active tab at the
        same time. Every read path answers through this so they agree; the
        stored flag remains the fallback for a record with no due date on file.
        """
        if record.is_returned or record.expected_return_at is None:
            return bool(record.is_overdue)
        due = record.expected_return_at
        if due.tzinfo is None:
            # MySQL hands back naive datetimes; every stored value is UTC.
            due = due.replace(tzinfo=timezone.utc)
        return bool(due < datetime.now(timezone.utc))

    async def mark_overdue_checkouts(self, organization_id: UUID | str) -> int:
        """Batch-mark overdue checkouts.  Call from a scheduled task, not from
        read endpoints, to avoid write-on-read overhead.
        """
        now = datetime.now(timezone.utc)
        result = await self.db.execute(
            update(CheckOutRecord)
            .where(
                CheckOutRecord.organization_id == str(organization_id),
                CheckOutRecord.is_returned.is_(False),
                CheckOutRecord.expected_return_at < now,
                CheckOutRecord.is_overdue.is_(False),
            )
            .values(is_overdue=True)
        )
        await self.db.commit()
        return int(rows_affected(result))

    # ============================================
    # Maintenance Management
    # ============================================

    # Fields allowed via kwargs when creating a maintenance record.
    # Prevents callers from overwriting id, organization_id, etc.
    _MAINTENANCE_ALLOWED_FIELDS = {
        "maintenance_type",
        "scheduled_date",
        "completed_date",
        "next_due_date",
        "performed_by",
        "vendor_name",
        "cost",
        "condition_before",
        "condition_after",
        "description",
        "parts_replaced",
        "parts_cost",
        "labor_hours",
        "passed",
        "notes",
        "issues_found",
        "attachments",
        "is_completed",
    }

    @staticmethod
    def _retires_via_maintenance(safe_data: Dict[str, Any]) -> bool:
        """Would this record's ``condition_after`` write RETIRED onto the item?

        Completion copies ``condition_after`` straight onto the item, which
        took an item to RETIRED with none of ``retire_item``'s lock, blocker
        checks or audit event, and left ``active`` true (MSUP-25). The same
        rule ``update_item`` applies: retirement is ``retire_item``'s alone.
        """
        value = safe_data.get("condition_after")
        return (
            getattr(value, "value", value) == ItemCondition.RETIRED.value
            if value
            else False
        )

    @classmethod
    def _apply_completion_to_item(
        cls,
        item: InventoryItem,
        *,
        maintenance_type: Any,
        completed: Any,
        next_due_date: Any,
        passed: Optional[bool],
        condition_after: Any,
    ) -> None:
        """Apply a completed maintenance record's effects to its item.

        The one definition both ways of completing a record go through:
        creating it already completed, and completing a scheduled one by
        PATCH. They drifted twice -- #2479 gated the inspection clock on the
        create path only, and the PATCH path never quarantined an item whose
        inspection failed -- and INV-17 made the PATCH path the ordinary route
        for both Complete work and Record inspection.
        """
        # Only an INSPECTION may move the inspection clock. This ran for any
        # completed record, so a repair or a cleaning rewrote
        # last_inspection_date and pushed next_inspection_due out by a whole
        # interval -- a coat repaired in August had its annual NFPA 1851
        # inspection silently rescheduled from April, and the department read
        # as compliant four months longer than it was.
        #
        # Nor may an older inspection, logged late, move it back: the newest
        # one on file decides when the next is due.
        if completed and isinstance(completed, str):
            completed = date.fromisoformat(completed)
        if (
            completed
            and is_inspection_type(maintenance_type)
            and (
                item.last_inspection_date is None
                or completed >= item.last_inspection_date
            )
        ):
            item.last_inspection_date = completed
            if item.inspection_interval_days:
                item.next_inspection_due = completed + timedelta(
                    days=item.inspection_interval_days
                )
            elif next_due_date:
                item.next_inspection_due = next_due_date

        # Historical work may update inspection dates but cannot undo retirement.
        if item.status == ItemStatus.RETIRED:
            return

        if condition_after:
            item.condition = condition_after
        # Completion never silently returns equipment to service. A failed
        # inspection must remain unavailable; successful work has a separate,
        # deliberate "Return to service" action.
        if passed is False:
            item.status = ItemStatus.IN_MAINTENANCE
            item.condition = ItemCondition.OUT_OF_SERVICE
        # `passed` is absent on a plain repair log, so the branch above does
        # not fire and an unsafe condition_after would otherwise be written
        # against an AVAILABLE item.
        cls._enforce_state_invariant(item)

    async def create_maintenance_record(
        self,
        item_id: UUID,
        organization_id: UUID | str,
        maintenance_data: Dict[str, Any],
        created_by: UUID | str,
    ) -> Tuple[Optional[MaintenanceRecord], Optional[str]]:
        """Create a maintenance record"""
        try:
            # INV-3 (XC-1 + silent no-op): item_id is client-supplied. Validate
            # it is in-org before writing. Without this, a foreign item_id was
            # stored on the org-stamped record, and — worse — a record created
            # with is_completed=True against a foreign/missing item hit the
            # `if item:` guard below, so _get_item_locked returned None and the
            # condition/inspection-date update was silently skipped: a
            # "completed" maintenance record that updated nothing and reported
            # success.
            exists = await self.db.execute(
                select(InventoryItem.id).where(
                    InventoryItem.id == str(item_id),
                    InventoryItem.organization_id == str(organization_id),
                )
            )
            if exists.scalar_one_or_none() is None:
                return None, "Item not found"

            safe_data = {
                k: v
                for k, v in maintenance_data.items()
                if k in self._MAINTENANCE_ALLOWED_FIELDS
            }
            if self._retires_via_maintenance(safe_data):
                return None, _RETIRE_VIA_RETIRE_ACTION
            # INV-4 (XC-1): a client-supplied performed_by must be an in-org user.
            await assert_in_org(
                self.db,
                User,
                safe_data.get("performed_by"),
                organization_id,
                allow_none=True,
                label="performed_by",
            )
            maintenance = MaintenanceRecord(
                organization_id=organization_id,
                item_id=item_id,
                created_by=created_by,
                **safe_data,
            )
            self.db.add(maintenance)
            await self.db.flush()  # assign maintenance.id for the NFPA detail FK

            # Persist structured NFPA 1851 inspection results when supplied.
            # This is filtered out of _MAINTENANCE_ALLOWED_FIELDS because it
            # belongs in its own table, not on the maintenance record.
            nfpa_inspection = maintenance_data.get("nfpa_inspection")
            if nfpa_inspection:
                self.db.add(
                    NFPAInspectionDetail(
                        maintenance_record_id=maintenance.id,
                        organization_id=organization_id,
                        **nfpa_inspection,
                    )
                )

            # If maintenance is completed, update item condition and schedule.
            # Lock the item row to prevent concurrent maintenance from
            # creating a lost-update race on condition/inspection dates.
            if maintenance_data.get("is_completed"):
                item = await self._get_item_locked(item_id, organization_id)
                if item:
                    self._apply_completion_to_item(
                        item,
                        maintenance_type=maintenance_data.get("maintenance_type"),
                        completed=maintenance_data.get("completed_date"),
                        next_due_date=maintenance_data.get("next_due_date"),
                        passed=maintenance_data.get("passed"),
                        condition_after=maintenance_data.get("condition_after"),
                    )
            elif maintenance_data.get("maintenance_type") == "repair":
                item = await self._get_item_locked(item_id, organization_id)
                # INV2-40: as on completion, a repair log cannot undo retirement.
                if item and item.status != ItemStatus.RETIRED:
                    item.status = ItemStatus.IN_MAINTENANCE

            await self.db.commit()
            await self.db.refresh(maintenance)
            return maintenance, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def update_maintenance_record(
        self,
        record_id: UUID,
        item_id: UUID,
        organization_id: UUID | str,
        update_data: Dict[str, Any],
    ) -> Tuple[Optional[MaintenanceRecord], Optional[str]]:
        """Update an existing maintenance record"""
        try:
            # INV-17: "Complete work" now closes an open record through this
            # path instead of creating a new one, so two officers can complete
            # the same record at once. The lock makes ``was_completed_before``
            # below the committed value, so the item's condition and dates are
            # updated by exactly one of them.
            result = await self.db.execute(
                select(MaintenanceRecord)
                .where(MaintenanceRecord.id == str(record_id))
                .where(MaintenanceRecord.item_id == str(item_id))
                .where(MaintenanceRecord.organization_id == str(organization_id))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            record = result.scalar_one_or_none()

            if not record:
                return None, "Maintenance record not found"

            # Only allow updating known safe fields
            safe_data = {
                k: v
                for k, v in update_data.items()
                if k in self._MAINTENANCE_ALLOWED_FIELDS
            }
            # Refused before the completion logic reads it: bool(None) would
            # skip the inspection checks and then write NULL to is_completed.
            reject_null_for_required(record, safe_data)
            if self._retires_via_maintenance(safe_data):
                return None, _RETIRE_VIA_RETIRE_ACTION

            was_completed_before = record.is_completed
            inspected_before = (
                record.completed_date
                if was_completed_before and is_inspection_type(record.maintenance_type)
                else None
            )

            # INV-4 (XC-1): a re-pointed performed_by must be an in-org user.
            if "performed_by" in safe_data:
                await assert_in_org(
                    self.db,
                    User,
                    safe_data.get("performed_by"),
                    organization_id,
                    allow_none=True,
                    label="performed_by",
                )

            completing = (
                bool(safe_data.get("is_completed")) and not was_completed_before
            )
            if completing:
                # INV-17: "Record inspection" now closes a scheduled inspection
                # through this path, so it must refuse what the create
                # validator refuses -- an inspection completed with no result
                # or no date would close the record without moving the
                # inspection clock or quarantining a failed item. Judged on the
                # values the record will hold once the update applies.
                final_type = safe_data.get("maintenance_type", record.maintenance_type)
                final_passed = (
                    safe_data["passed"] if "passed" in safe_data else record.passed
                )
                if is_inspection_type(final_type):
                    if final_passed is None:
                        return None, "A pass/fail result is required for inspections"
                    if not (safe_data.get("completed_date") or record.completed_date):
                        return None, "Completion date is required for completed work"

            for key, value in safe_data.items():
                setattr(record, key, value)

            # If is_completed just changed to True, update the item exactly as
            # creating an already-completed record does. Lock the item row to
            # prevent concurrent updates from racing.
            if completing:
                item = await self._get_item_locked(item_id, organization_id)
                if item:
                    # `record`, not `safe_data`: the type and result are read
                    # AFTER the update is applied, so a call that completes a
                    # record and corrects its type in one go is judged on what
                    # it ends up being, not on what it was.
                    self._apply_completion_to_item(
                        item,
                        maintenance_type=record.maintenance_type,
                        completed=safe_data.get("completed_date")
                        or record.completed_date,
                        next_due_date=safe_data.get("next_due_date")
                        or record.next_due_date,
                        passed=record.passed,
                        condition_after=safe_data.get("condition_after"),
                    )
            elif was_completed_before and safe_data.keys() & _INSPECTION_CLOCK_FIELDS:
                await self._reset_inspection_clock(
                    item_id, organization_id, inspected_before
                )

            await self.db.commit()
            await self.db.refresh(record)
            return record, None
        except Exception as e:
            await self.db.rollback()
            return None, str(e)

    async def _reset_inspection_clock(
        self,
        item_id: UUID,
        organization_id: UUID | str,
        inspected_before: Optional[date],
    ) -> None:
        """Set an item's inspection dates again after a completed record changed.

        The item copies its dates from its newest completed inspection. When
        that record's date or type is corrected the copy has to follow, or the
        item keeps a due date worked out from an inspection that did not
        happen then. An item whose date did not come from the corrected record
        (``inspected_before``) keeps it, unless the record is now the newest.
        """
        item = await self._get_item_locked(item_id, organization_id)
        if not item:
            return
        await self.db.flush()
        newest = (
            await self.db.execute(
                select(MaintenanceRecord)
                .where(
                    MaintenanceRecord.item_id == str(item_id),
                    MaintenanceRecord.organization_id == str(organization_id),
                    MaintenanceRecord.is_completed.is_(True),
                    MaintenanceRecord.completed_date.is_not(None),
                    MaintenanceRecord.maintenance_type.in_(
                        INSPECTION_MAINTENANCE_TYPES
                    ),
                )
                .order_by(MaintenanceRecord.completed_date.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        current = item.last_inspection_date
        came_from_record = inspected_before is not None and current == inspected_before
        if newest is None:
            if came_from_record:
                item.last_inspection_date = None
                item.next_inspection_due = None
            return
        inspected = newest.completed_date
        if inspected is None:
            return
        if not (came_from_record or current is None or inspected > current):
            return
        item.last_inspection_date = inspected
        if item.inspection_interval_days:
            item.next_inspection_due = inspected + timedelta(
                days=item.inspection_interval_days
            )
        elif newest.next_due_date:
            item.next_inspection_due = newest.next_due_date

    async def get_maintenance_due(
        self,
        organization_id: UUID | str,
        days_ahead: int = 30,
        exclude_item_types: Iterable[ItemType] = (),
    ) -> List[InventoryItem]:
        """Get items with maintenance due within specified days.

        ``exclude_item_types`` leaves out a domain the caller may not see.
        """
        cutoff_date = await resolve_org_today(self.db, organization_id) + timedelta(
            days=days_ahead
        )

        query = (
            select(InventoryItem)
            .where(InventoryItem.organization_id == str(organization_id))
            .where(InventoryItem.active.is_(True))
            .where(InventoryItem.next_inspection_due <= cutoff_date)
            .options(selectinload(InventoryItem.category))
            .order_by(InventoryItem.next_inspection_due)
        )
        if exclude_item_types:
            query = query.where(
                self._outside_domains(organization_id, exclude_item_types)
            )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_never_inspected(
        self,
        organization_id: UUID | str,
        limit: int = 200,
        exclude_item_types: Iterable[ItemType] = (),
    ) -> List[InventoryItem]:
        """Active items that need inspecting and have never had one.

        ``get_maintenance_due`` lists items by ``next_inspection_due``, which
        only a completed inspection sets, so an item whose category requires
        maintenance (or which carries its own interval) had no date and never
        appeared there (workflow review W42-6). The owner chose to list these
        on their own rather than count them as due: what "due" means, and the
        dashboard counts built on it, are unchanged.

        An item given a due date by hand is excluded, since the due list
        already shows it. ``exclude_item_types`` leaves out a domain the caller
        may not see.
        """
        query = (
            select(InventoryItem)
            .outerjoin(
                InventoryCategory, InventoryItem.category_id == InventoryCategory.id
            )
            .where(InventoryItem.organization_id == str(organization_id))
            .where(InventoryItem.active.is_(True))
            .where(InventoryItem.last_inspection_date.is_(None))
            .where(InventoryItem.next_inspection_due.is_(None))
            .where(
                or_(
                    InventoryItem.inspection_interval_days > 0,
                    InventoryCategory.requires_maintenance.is_(True),
                )
            )
            .options(selectinload(InventoryItem.category))
            .order_by(InventoryItem.name, InventoryItem.id)
            .limit(limit)
        )
        if exclude_item_types:
            query = query.where(
                self._outside_domains(organization_id, exclude_item_types)
            )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_item_maintenance_history(
        self,
        item_id: UUID,
        organization_id: UUID | str,
        skip: int = 0,
        limit: int = 100,
        open_only: bool = False,
    ) -> List[MaintenanceRecord]:
        """Get maintenance history for an item with pagination.

        ``open_only`` returns just the records not yet completed, oldest first,
        for the "Complete work" picker (INV-17). The default ordering sorts by
        ``completed_date`` descending, which puts every open record (NULL date)
        last under MySQL — past the page limit on an item with a long history.
        """
        query = (
            select(MaintenanceRecord)
            .where(MaintenanceRecord.item_id == str(item_id))
            .where(MaintenanceRecord.organization_id == str(organization_id))
            .options(selectinload(MaintenanceRecord.technician))
        )
        if open_only:
            query = query.where(MaintenanceRecord.is_completed.is_(False)).order_by(
                MaintenanceRecord.scheduled_date.is_(None),
                MaintenanceRecord.scheduled_date.asc(),
                MaintenanceRecord.created_at.asc(),
            )
        else:
            query = query.order_by(MaintenanceRecord.completed_date.desc())
        result = await self.db.execute(query.offset(skip).limit(limit))
        return list(result.scalars().all())

    # ============================================
    # Reporting & Analytics
    # ============================================

    async def item_ids_in_low_stock_categories(
        self,
        organization_id: UUID | str,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
    ) -> List[str]:
        """Ids of the active items filed under a category that
        :meth:`get_low_stock_items` reports as low.

        The dashboard's Low stock tile counts those categories, and its link
        opens the items list; reusing the same scan here keeps the list on the
        categories the tile counted rather than a second definition of "low"
        (an item's own reorder point is a different question — see
        :meth:`get_low_stock_items_for_alerts`).
        """
        org_id = str(organization_id)
        low = await self.get_low_stock_items(
            org_id, exclude_item_types=exclude_item_types
        )
        category_ids = [str(row["category_id"]) for row in low]
        if not category_ids:
            return []
        result = await self.db.execute(
            select(InventoryItem.id)
            .where(InventoryItem.organization_id == org_id)
            .where(InventoryItem.category_id.in_(category_ids))
            .where(InventoryItem.active.is_(True))
        )
        return [str(i) for i in result.scalars().all()]

    async def get_low_stock_items(
        self,
        organization_id: UUID | str,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
        skip: int = 0,
        limit: Optional[int] = None,
    ) -> List[Dict[str, Any]]:
        """Get categories with low stock, using the sum of item quantities
        rather than a simple row count, and include the names of low-stock items.
        ``exclude_item_types`` leaves out categories of those domains;
        ``skip`` / ``limit`` page the categories (by name) — the default is
        every category, as the dashboard reads it.

        An item's on-hand is read the way :meth:`get_low_stock_items_for_alerts`
        reads it: from its in-date stock lots when it has any lot at all, and
        from ``InventoryItem.quantity`` otherwise. Lot bookkeeping never
        touches ``quantity``, so summing that column alone read a category of
        lot-stocked supplies as empty whatever its lots held (W47-6)."""
        org_id = str(organization_id)
        today = await resolve_org_today(self.db, org_id)

        # Ready units per lot-stocked item. An item with only expired lots is
        # still present here with zero, so it reads as empty rather than
        # falling back to a quantity column nobody maintains.
        lot_totals = (
            select(
                InventoryLot.inventory_item_id.label("item_id"),
                func.sum(
                    case(
                        (
                            self._usable_lot(org_id, today),
                            InventoryLot.quantity,
                        ),
                        else_=0,
                    )
                ).label("ready"),
            )
            .where(InventoryLot.organization_id == org_id)
            .group_by(InventoryLot.inventory_item_id)
            .subquery()
        )
        on_hand = case(
            (
                lot_totals.c.item_id.isnot(None),
                func.coalesce(lot_totals.c.ready, 0),
            ),
            else_=func.coalesce(InventoryItem.quantity, 0),
        )
        current_stock = func.coalesce(func.sum(on_hand), 0)

        query = (
            select(InventoryCategory, current_stock.label("current_stock"))
            .join(InventoryItem, InventoryCategory.id == InventoryItem.category_id)
            .outerjoin(lot_totals, lot_totals.c.item_id == InventoryItem.id)
            .where(InventoryCategory.organization_id == org_id)
            .where(InventoryCategory.active.is_(True))
            .where(InventoryItem.active.is_(True))
            .where(self._shelf_lots_count(org_id))
            .where(InventoryCategory.low_stock_threshold.isnot(None))
        )
        if exclude_item_types:
            query = query.where(
                InventoryCategory.item_type.notin_(list(exclude_item_types))
            )
        query = (
            query.group_by(InventoryCategory.id)
            .having(current_stock <= InventoryCategory.low_stock_threshold)
            .order_by(InventoryCategory.name, InventoryCategory.id)
        )
        if skip:
            query = query.offset(skip)
        if limit is not None:
            query = query.limit(limit)
        result = await self.db.execute(query)
        categories = result.all()

        # The lowest items of every category on the page in one query rather
        # than one query per category: the page can be every category the
        # department has.
        item_details: Dict[str, List[Dict[str, Any]]] = {}
        if categories:
            rank = (
                func.row_number()
                .over(
                    partition_by=InventoryItem.category_id,
                    order_by=(on_hand.asc(), InventoryItem.id.asc()),
                )
                .label("rank")
            )
            ranked = (
                select(
                    InventoryItem.category_id,
                    InventoryItem.id,
                    InventoryItem.name,
                    on_hand.label("quantity"),
                    rank,
                )
                .outerjoin(lot_totals, lot_totals.c.item_id == InventoryItem.id)
                .where(
                    InventoryItem.category_id.in_(
                        [category.id for category, _ in categories]
                    )
                )
                .where(InventoryItem.active.is_(True))
                .where(self._shelf_lots_count(org_id))
                .subquery()
            )
            items_result = await self.db.execute(
                select(
                    ranked.c.category_id,
                    ranked.c.id,
                    ranked.c.name,
                    ranked.c.quantity,
                )
                .where(ranked.c.rank <= LOW_STOCK_ITEMS_PER_CATEGORY)
                .order_by(ranked.c.category_id, ranked.c.rank)
            )
            for row in items_result.all():
                # The id lets a reorder raised from this alert link the item,
                # which receiving it requires (W41-5).
                item_details.setdefault(row.category_id, []).append(
                    {"id": row.id, "name": row.name, "quantity": int(row.quantity)}
                )

        return [
            {
                "category_id": category.id,
                "category_name": category.name,
                "item_type": category.item_type,
                "current_stock": int(stock),
                "threshold": category.low_stock_threshold,
                "items": item_details.get(category.id, []),
            }
            for category, stock in categories
        ]

    @staticmethod
    def _needs_maintenance(cutoff: date):
        """Items due an inspection by ``cutoff``, or already in maintenance.

        One condition rather than two counts added together: an item can be
        both, and was counted twice (INV2-29).
        """
        return or_(
            InventoryItem.next_inspection_due <= cutoff,
            InventoryItem.status == ItemStatus.IN_MAINTENANCE,
        )

    async def get_inventory_summary(
        self,
        organization_id: UUID | str,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
    ) -> Dict[str, Any]:
        """Get overall inventory summary statistics.

        ``exclude_item_types`` leaves a domain out of every figure, items and
        checkouts alike, the way :meth:`get_items` carves it out of a listing.
        """
        item_filters = [
            InventoryItem.organization_id == str(organization_id),
            InventoryItem.active.is_(True),
        ]
        checkout_filters = [CheckOutRecord.organization_id == str(organization_id)]
        if exclude_item_types:
            item_filters.append(
                self._outside_domains(organization_id, exclude_item_types)
            )
            checkout_filters.append(
                CheckOutRecord.item_id.in_(
                    self._item_ids_outside_domains(organization_id, exclude_item_types)
                )
            )

        stock_result = await self.db.scalars(
            select(InventoryItem)
            .options(
                load_only(
                    InventoryItem.id,
                    InventoryItem.quantity,
                    InventoryItem.apparatus_only,
                    InventoryItem.current_value,
                )
            )
            .where(*item_filters)
        )
        stock_items = list(stock_result.all())
        ready_stock = await self.ready_on_hand(str(organization_id), stock_items)
        total_items = sum(units for units, _ in ready_stock.values())
        total_value = sum(
            (
                item.current_value * ready_stock[item.id][0]
                for item in stock_items
                if item.current_value is not None
            ),
            Decimal("0.00"),
        )

        # Items by status
        status_result = await self.db.execute(
            select(
                InventoryItem.status,
                func.count(InventoryItem.id).label("count"),
            )
            .where(*item_filters)
            .group_by(InventoryItem.status)
        )
        items_by_status = {status.value: count for status, count in status_result.all()}

        # Items by condition
        condition_result = await self.db.execute(
            select(
                InventoryItem.condition,
                func.count(InventoryItem.id).label("count"),
            )
            .where(*item_filters)
            .group_by(InventoryItem.condition)
        )
        items_by_condition = {
            row.condition.value: row.count for row in condition_result.all()
        }

        # Items by domain, for the supply-line entry points on the inventory
        # admin hub.
        #
        # A row count, deliberately unlike `total_items` above, which sums
        # quantities. This number sits on a card linking straight to
        # GET /items?item_type=..., and that endpoint reports rows: two numbers
        # disagreeing about the same set on the same screen read as a bug even
        # when each is right on its own terms.
        #
        # Medical is excluded to match GET /items, which carves it out — EMS
        # stock is gated on inventory.view_medical and this response is not.
        # An item with no category carries no domain and lands in no bucket.
        type_result = await self.db.execute(
            select(
                InventoryCategory.item_type,
                func.count(InventoryItem.id).label("count"),
            )
            .join(
                InventoryCategory,
                # Org-scoped inside the join rather than left to the outer
                # filter, for the reason spelled out on _category_ids_of_type:
                # without it an item could match another organization's
                # category.
                and_(
                    InventoryItem.category_id == InventoryCategory.id,
                    InventoryCategory.organization_id == str(organization_id),
                ),
            )
            .where(InventoryItem.organization_id == str(organization_id))
            .where(InventoryItem.active.is_(True))
            .where(InventoryCategory.item_type.notin_(list(MEDICAL_ITEM_TYPES)))
            .group_by(InventoryCategory.item_type)
        )
        items_by_type = {row.item_type.value: row.count for row in type_result.all()}

        # Row count of the non-medical catalog, deliberately unlike the
        # quantity-summing ``total_items`` above: this is the number a card
        # linking to /inventory/admin/items shows, and that listing carves
        # medical stock out with this same predicate. ``_outside_domains``
        # rather than a category join, so an item nobody has filed yet is
        # counted here exactly as the listing counts it.
        non_medical_result = await self.db.execute(
            select(func.count(InventoryItem.id)).where(
                *item_filters,
                self._outside_domains(organization_id, MEDICAL_ITEM_TYPES),
            )
        )
        non_medical_items = non_medical_result.scalar() or 0

        # Active checkouts
        checkout_result = await self.db.execute(
            select(func.count(CheckOutRecord.id)).where(
                *checkout_filters, CheckOutRecord.is_returned.is_(False)
            )
        )
        active_checkouts = checkout_result.scalar()

        # Overdue checkouts, judged against the deadline now rather than the
        # stored flag: the flag is refreshed by a daily task, so between the
        # deadline passing and that run the flag says no while the overdue
        # listing (which compares the deadline) says yes.
        overdue_result = await self.db.execute(
            select(func.count(CheckOutRecord.id)).where(
                *checkout_filters,
                overdue_checkout_clause(datetime.now(timezone.utc)),
            )
        )
        overdue_checkouts = overdue_result.scalar()

        # Maintenance due -- a COUNT, not a materialized `.all()` (the INV-22
        # shape flagged separately on `get_maintenance_due` itself, which
        # this summary doesn't need: only the count was ever read out of the
        # list below). Mirrors `get_user_inventory_summary`'s own maintenance-
        # due count a few hundred lines down, which was already written this
        # way. Reuses `item_filters` (org, active, and exclude_item_types via
        # `_outside_domains`) rather than re-deriving them, so this can't
        # drift from what `total_items` etc. above already counted against.
        maintenance_cutoff = await resolve_org_today(
            self.db, organization_id
        ) + timedelta(days=MAINTENANCE_WINDOW_DAYS)
        maintenance_due_result = await self.db.execute(
            select(func.count(InventoryItem.id)).where(
                *item_filters, self._needs_maintenance(maintenance_cutoff)
            )
        )
        maintenance_due_count = maintenance_due_result.scalar() or 0

        # Use the larger of checkout records vs items with checked_out status
        # to ensure the dashboard reflects reality regardless of sync state
        items_checked_out = items_by_status.get("checked_out", 0)
        effective_checkouts = max(active_checkouts or 0, items_checked_out)

        return {
            "total_items": total_items,
            "items_by_status": items_by_status,
            "items_by_condition": items_by_condition,
            "items_by_type": items_by_type,
            "non_medical_items": non_medical_items,
            "total_value": float(total_value),
            "active_checkouts": effective_checkouts,
            "overdue_checkouts": overdue_checkouts or 0,
            "maintenance_due_count": maintenance_due_count,
        }

    async def get_user_inventory_summary(
        self, organization_id: UUID | str, user_id: str
    ) -> Dict[str, Any]:
        """Get inventory summary scoped to a single user's checkouts and
        assignments."""
        org_id = str(organization_id)

        # Item IDs the user currently has checked out
        checkout_items_q = (
            select(CheckOutRecord.item_id)
            .where(CheckOutRecord.organization_id == org_id)
            .where(CheckOutRecord.user_id == user_id)
            .where(CheckOutRecord.is_returned.is_(False))
        )
        checkout_item_ids_result = await self.db.execute(checkout_items_q)
        checkout_item_ids = {row[0] for row in checkout_item_ids_result.all()}

        # Item IDs permanently assigned to the user
        assignment_items_q = (
            select(ItemAssignment.item_id)
            .where(ItemAssignment.organization_id == org_id)
            .where(ItemAssignment.user_id == user_id)
            .where(ItemAssignment.is_active.is_(True))
        )
        assignment_item_ids_result = await self.db.execute(assignment_items_q)
        assignment_item_ids = {row[0] for row in assignment_item_ids_result.all()}

        user_item_ids = checkout_item_ids | assignment_item_ids

        if not user_item_ids:
            return {
                "total_items": 0,
                "items_by_status": {},
                "items_by_condition": {},
                "total_value": 0.0,
                "active_checkouts": 0,
                "overdue_checkouts": 0,
                "maintenance_due_count": 0,
            }

        # Total items (sum quantities)
        total_result = await self.db.execute(
            select(func.coalesce(func.sum(InventoryItem.quantity), 0))
            .where(InventoryItem.id.in_(user_item_ids))
            .where(InventoryItem.active.is_(True))
        )
        total_items = total_result.scalar()

        # Items by status
        status_result = await self.db.execute(
            select(
                InventoryItem.status,
                func.count(InventoryItem.id).label("count"),
            )
            .where(InventoryItem.id.in_(user_item_ids))
            .where(InventoryItem.active.is_(True))
            .group_by(InventoryItem.status)
        )
        items_by_status = {status.value: count for status, count in status_result.all()}

        # Items by condition
        condition_result = await self.db.execute(
            select(
                InventoryItem.condition,
                func.count(InventoryItem.id).label("count"),
            )
            .where(InventoryItem.id.in_(user_item_ids))
            .where(InventoryItem.active.is_(True))
            .group_by(InventoryItem.condition)
        )
        items_by_condition = {
            row.condition.value: row.count for row in condition_result.all()
        }

        # Total value
        value_result = await self.db.execute(
            select(
                func.coalesce(
                    func.sum(InventoryItem.current_value * InventoryItem.quantity),
                    0,
                )
            )
            .where(InventoryItem.id.in_(user_item_ids))
            .where(InventoryItem.active.is_(True))
        )
        total_value = value_result.scalar() or Decimal("0.00")

        # User's active checkouts
        active_checkouts = len(checkout_item_ids)

        # User's overdue checkouts
        overdue_result = await self.db.execute(
            select(func.count(CheckOutRecord.id))
            .where(CheckOutRecord.organization_id == org_id)
            .where(CheckOutRecord.user_id == user_id)
            .where(overdue_checkout_clause(datetime.now(timezone.utc)))
        )
        overdue_checkouts = overdue_result.scalar() or 0

        # Maintenance due on user's items
        cutoff_date = await resolve_org_today(self.db, org_id) + timedelta(
            days=MAINTENANCE_WINDOW_DAYS
        )
        maint_result = await self.db.execute(
            select(func.count(InventoryItem.id))
            .where(InventoryItem.id.in_(user_item_ids))
            .where(InventoryItem.active.is_(True))
            .where(self._needs_maintenance(cutoff_date))
        )
        maintenance_due_count = maint_result.scalar() or 0

        return {
            "total_items": total_items,
            "items_by_status": items_by_status,
            "items_by_condition": items_by_condition,
            "total_value": float(total_value),
            "active_checkouts": active_checkouts,
            "overdue_checkouts": overdue_checkouts,
            "maintenance_due_count": maintenance_due_count,
        }

    async def get_summary_by_location(
        self,
        organization_id: UUID | str,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
    ) -> List[Dict[str, Any]]:
        """Get inventory summary grouped by location.

        ``exclude_item_types`` carves a domain out of every figure, the way
        :meth:`get_items` carves it out of a listing — and the caller that
        wants the panel to agree with a listing must pass the same value that
        listing was fetched with. This panel sits directly above the row list
        on the items page, so a domain counted here and excluded there puts a
        location card on screen whose rows the page can never show: the gear
        page reported 82 units across 8 items while listing 30 units across 6,
        the difference being medical stock that lives on its own page.
        """
        domain_filters = (
            [self._outside_domains(organization_id, exclude_item_types)]
            if exclude_item_types
            else []
        )

        result = await self.db.execute(
            select(InventoryItem, Location.name)
            .options(
                load_only(
                    InventoryItem.id,
                    InventoryItem.location_id,
                    InventoryItem.quantity,
                    InventoryItem.apparatus_only,
                    InventoryItem.current_value,
                )
            )
            .outerjoin(
                Location,
                and_(
                    InventoryItem.location_id == Location.id,
                    Location.organization_id == str(organization_id),
                ),
            )
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.active.is_(True),
                or_(InventoryItem.location_id.is_(None), Location.id.is_not(None)),
                *domain_filters,
            )
        )
        rows = result.all()
        ready_stock = await self.ready_on_hand(
            str(organization_id), [item for item, _ in rows]
        )
        by_location: Dict[Optional[str], Dict[str, Any]] = {}
        for item, location_name in rows:
            summary = by_location.setdefault(
                item.location_id,
                {
                    "location_id": item.location_id,
                    "location_name": (
                        "Unassigned" if item.location_id is None else location_name
                    ),
                    "item_count": 0,
                    "total_quantity": 0,
                    "total_value": Decimal("0.00"),
                },
            )
            units, _ = ready_stock[item.id]
            summary["item_count"] += 1
            summary["total_quantity"] += units
            if item.current_value is not None:
                summary["total_value"] += item.current_value * units

        for summary in by_location.values():
            summary["total_value"] = float(summary["total_value"])
        return sorted(
            by_location.values(),
            key=lambda summary: (
                summary["location_id"] is None,
                -summary["item_count"],
            ),
        )

    async def get_user_inventory(
        self, user_id: UUID, organization_id: UUID | str
    ) -> Dict[str, Any]:
        """Get all inventory items for a specific user (for dashboard)"""
        # Permanent assignments
        assignments = await self.get_user_assignments(
            user_id, organization_id, active_only=True
        )

        # Active checkouts
        checkouts = await self.get_active_checkouts(organization_id, user_id=user_id)

        # Active pool issuances
        issuances = await self.get_user_issuances(
            user_id, organization_id, active_only=True
        )

        return {
            "permanent_assignments": [
                {
                    "assignment_id": a.id,
                    "item_id": a.item.id,
                    "item_name": a.item.name,
                    "serial_number": a.item.serial_number,
                    "asset_tag": a.item.asset_tag,
                    "condition": a.item.condition.value,
                    "assigned_date": a.assigned_date,
                    "category_name": a.item.category.name if a.item.category else None,
                    # ItemAssignment has no per-assignment quantity column: a
                    # permanent assignment is one physical unit (serialized
                    # gear). a.item.quantity is the catalog's on-hand stock,
                    # which inflated dashboard counts — one assignment of an
                    # item with 50 units in stock displayed as 50.
                    "quantity": 1,
                }
                for a in assignments
            ],
            "active_checkouts": [
                {
                    "checkout_id": c.id,
                    "item_id": c.item.id,
                    "item_name": c.item.name,
                    "checked_out_at": c.checked_out_at,
                    "expected_return_at": c.expected_return_at,
                    "is_overdue": self.checkout_is_overdue(c),
                }
                for c in checkouts
            ],
            "issued_items": [
                {
                    "issuance_id": i.id,
                    "item_id": i.item.id,
                    "item_name": i.item.name,
                    "quantity_issued": i.quantity_issued,
                    "issued_at": i.issued_at,
                    "size": i.item.size,
                    "category_name": i.item.category.name if i.item.category else None,
                }
                for i in issuances
            ],
        }

    async def get_members_inventory_summary(
        self,
        organization_id: UUID | str,
        search: Optional[str] = None,
        include_user_id: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """
        Return every active member in the organization with counts of their
        permanent assignments, active checkouts, active issuances, and overdue items.

        ``include_user_id`` keeps one named member in the result whatever their
        status. A departure clearance is created *after* the drop sets the
        member inactive, so the one person whose outstanding gear the clearance
        queue is about is precisely the one the active-only filter removes —
        and the hub's "Review" link then landed on a list they were not in.
        The named member still has to pass ``search``: a caller who has typed a
        filter means it.

        Uses subquery aggregation to produce the result in a single round-trip.
        """
        org_id = str(organization_id)

        # Subqueries for per-user counts
        assign_sub = (
            select(
                ItemAssignment.user_id.label("uid"),
                func.count(ItemAssignment.id).label("cnt"),
            )
            .where(ItemAssignment.organization_id == org_id)
            .where(ItemAssignment.is_active.is_(True))
            .group_by(ItemAssignment.user_id)
        ).subquery("a_sub")

        checkout_sub = (
            select(
                CheckOutRecord.user_id.label("uid"),
                func.count(CheckOutRecord.id).label("cnt"),
            )
            .where(CheckOutRecord.organization_id == org_id)
            .where(CheckOutRecord.is_returned.is_(False))
            .group_by(CheckOutRecord.user_id)
        ).subquery("co_sub")

        overdue_sub = (
            select(
                CheckOutRecord.user_id.label("uid"),
                func.count(CheckOutRecord.id).label("cnt"),
            )
            .where(CheckOutRecord.organization_id == org_id)
            .where(overdue_checkout_clause(datetime.now(timezone.utc)))
            .group_by(CheckOutRecord.user_id)
        ).subquery("od_sub")

        issue_sub = (
            select(
                ItemIssuance.user_id.label("uid"),
                func.coalesce(func.sum(ItemIssuance.quantity_issued), 0).label("cnt"),
            )
            .where(ItemIssuance.organization_id == org_id)
            .where(ItemIssuance.is_returned.is_(False))
            .group_by(ItemIssuance.user_id)
        ).subquery("i_sub")

        # Main query: LEFT JOIN user to each subquery
        query = (
            select(
                User.id,
                User.username,
                User.first_name,
                User.last_name,
                User.preferred_name,
                User.membership_number,
                User.rank,
                User.station,
                func.coalesce(assign_sub.c.cnt, 0).label("permanent_count"),
                func.coalesce(checkout_sub.c.cnt, 0).label("checkout_count"),
                func.coalesce(overdue_sub.c.cnt, 0).label("overdue_count"),
                func.coalesce(issue_sub.c.cnt, 0).label("issued_count"),
            )
            .outerjoin(assign_sub, User.id == assign_sub.c.uid)
            .outerjoin(checkout_sub, User.id == checkout_sub.c.uid)
            .outerjoin(overdue_sub, User.id == overdue_sub.c.uid)
            .outerjoin(issue_sub, User.id == issue_sub.c.uid)
            .where(User.organization_id == org_id)
        )

        if include_user_id:
            query = query.where(
                or_(
                    User.status.in_(ACTIVE_ACCOUNT_STATUSES),
                    User.id == str(include_user_id),
                )
            )
        else:
            query = query.where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))

        if search:
            pattern = like_pattern(search)
            query = query.where(
                or_(
                    User.username.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    User.first_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    User.preferred_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    User.last_name.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    User.membership_number.ilike(pattern, escape=LIKE_ESCAPE_CHAR),
                    # The list shows whole names, so a whole name finds its row.
                    func.concat(User.first_name, " ", User.last_name).ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                    func.concat(User.preferred_name, " ", User.last_name).ilike(
                        pattern, escape=LIKE_ESCAPE_CHAR
                    ),
                )
            )

        query = query.order_by(User.last_name, User.first_name)
        rows = await self.db.execute(query)

        result = []
        for row in rows.all():
            perm = row.permanent_count
            co = row.checkout_count
            iss = row.issued_count
            full_name = " ".join(filter(None, [row.first_name, row.last_name])) or None
            display_name = (
                format_display_name(row.first_name, row.last_name, row.preferred_name)
                or None
            )
            result.append(
                {
                    "user_id": row.id,
                    "username": row.username,
                    "first_name": row.first_name,
                    "last_name": row.last_name,
                    "preferred_name": row.preferred_name,
                    "full_name": full_name,
                    "display_name": display_name,
                    "membership_number": row.membership_number,
                    "rank": row.rank,
                    "station": row.station,
                    "permanent_count": perm,
                    "checkout_count": co,
                    "issued_count": iss,
                    "overdue_count": row.overdue_count,
                    "total_items": perm + co + iss,
                }
            )
        return result

    # ============================================
    # Barcode / Serial / Asset Tag Lookup
    # ============================================

    async def _lookup_by_item_id(
        self, item_id: str, organization_id: UUID | str
    ) -> Optional[Tuple[InventoryItem, str, str]]:
        """
        Look up an item directly by its ID.
        Returns (item, matched_field, matched_value) or None.
        Used by batch operations when the frontend already knows the item ID.
        """
        org_id = str(organization_id)
        result = await self.db.execute(
            select(InventoryItem)
            .where(
                InventoryItem.id == str(item_id),
                InventoryItem.organization_id == org_id,
                InventoryItem.is_findable,
            )
            .options(selectinload(InventoryItem.category))
            .limit(1)
        )
        item = result.scalar_one_or_none()
        if not item:
            return None

        # Return the best identifier for the matched_field
        if item.barcode:
            return item, "barcode", item.barcode
        if item.serial_number:
            return item, "serial_number", item.serial_number
        if item.asset_tag:
            return item, "asset_tag", item.asset_tag
        return item, "name", item.name

    async def lookup_by_code(
        self, code: str, organization_id: UUID | str
    ) -> Optional[Tuple[InventoryItem, str, str]]:
        """
        Look up an item by barcode, serial number, or asset tag.
        Returns (item, matched_field, matched_value) or None.

        Uses a single query with OR to avoid up to 3 round-trips,
        then determines the matched field from the result.
        """
        code = code.strip()
        if not code:
            return None

        org_id = str(organization_id)

        result = await self.db.execute(
            select(InventoryItem)
            .where(
                InventoryItem.organization_id == org_id,
                InventoryItem.is_findable,
                or_(
                    InventoryItem.barcode == code,
                    InventoryItem.serial_number == code,
                    InventoryItem.asset_tag == code,
                ),
            )
            .options(selectinload(InventoryItem.category))
            .limit(3)  # at most one per field in a well-constrained DB
        )
        items = result.scalars().all()

        if not items:
            return None

        # Return the best match by priority: barcode > serial > asset_tag
        for field in ("barcode", "serial_number", "asset_tag"):
            for item in items:
                if getattr(item, field) == code:
                    return item, field, code

        # Fallback (shouldn't happen if query is correct)
        return items[0], "barcode", code

    async def search_by_code(
        self,
        code: str,
        organization_id: UUID | str,
        limit: int = 20,
    ) -> List[Tuple[InventoryItem, str, str]]:
        """
        Search items by partial barcode, serial number, asset tag, or name.
        Returns a list of (item, matched_field, matched_value) tuples.
        Uses substring matching so partial codes return results.

        Runs a single DB query with OR across all searchable fields, then
        assigns the best matched_field in Python based on priority order:
        barcode > serial_number > asset_tag > name > size > color.
        """
        code = code.strip()
        if not code:
            return []

        org_id = str(organization_id)
        search_term = like_pattern(code)

        # Priority-ordered fields to search
        field_names = ["barcode", "serial_number", "asset_tag", "name", "size", "color"]
        field_cols = [
            InventoryItem.barcode,
            InventoryItem.serial_number,
            InventoryItem.asset_tag,
            InventoryItem.name,
            InventoryItem.size,
            InventoryItem.color,
        ]

        # Single query: match any of the fields
        result = await self.db.execute(
            select(InventoryItem)
            .where(
                InventoryItem.organization_id == org_id,
                InventoryItem.is_findable,
                or_(
                    *[
                        col.ilike(search_term, escape=LIKE_ESCAPE_CHAR)
                        for col in field_cols
                    ]
                ),
            )
            .options(selectinload(InventoryItem.category))
            # The item whose own code this is must survive the limit: a short
            # scanned code is part of many longer ones.
            .order_by(
                case(
                    (
                        or_(
                            InventoryItem.barcode == code,
                            InventoryItem.serial_number == code,
                            InventoryItem.asset_tag == code,
                        ),
                        0,
                    ),
                    else_=1,
                ),
                InventoryItem.name,
                InventoryItem.id,
            )
            .limit(limit * 2)  # fetch extra to allow dedup headroom
        )
        items = result.scalars().all()

        # Determine the highest-priority matched field for each item.
        # Compare against the RAW code, not the LIKE-escaped pattern: a search
        # for "50%" escapes to "50\\%", which never matches the stored value,
        # so every hit would fall through to the "name" default.
        results: List[Tuple[InventoryItem, str, str]] = []
        safe_lower = code.lower()
        for item in items:
            matched_field = "name"
            matched_value = item.name or ""
            for fname in field_names:
                val = getattr(item, fname) or ""
                if val and safe_lower in val.lower():
                    matched_field = fname
                    matched_value = val
                    break
            results.append((item, matched_field, matched_value))

        # The item whose own code was given first, then by field priority so
        # barcode matches come before name matches.
        priority = {name: i for i, name in enumerate(field_names)}

        def _is_own_code(item: InventoryItem) -> bool:
            own = (item.barcode, item.serial_number, item.asset_tag)
            return any((value or "").lower() == safe_lower for value in own)

        results.sort(key=lambda r: (not _is_own_code(r[0]), priority.get(r[1], 99)))

        return results[:limit]

    async def find_storage_areas_by_code(
        self, code: str, organization_id: UUID | str
    ) -> List[StorageArea]:
        """Active storage areas whose label barcode is exactly ``code`` (INV-8).

        Exact, case-insensitive match rather than the substring search items
        get: a shelf label is scanned whole, and a partial match would put
        every ``SA-…`` shelf into the results of an unrelated item scan.
        """
        code = code.strip()
        if not code:
            return []
        result = await self.db.execute(
            select(StorageArea)
            .where(
                StorageArea.organization_id == str(organization_id),
                StorageArea.is_active.is_(True),
                func.upper(StorageArea.barcode) == code.upper(),
            )
            .order_by(StorageArea.name)
            .limit(5)
        )
        return list(result.scalars().all())

    # ============================================
    # Item distribution (scan-to-assign or loan)
    # ============================================

    async def distribute_items(
        self,
        user_id: UUID,
        organization_id: UUID | str,
        performed_by: UUID | str,
        items: List[Dict[str, Any]],
        reason: Optional[str] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Distribute scanned items using the explicitly requested operation for
        individual gear. Quantity-tracked stock always follows pool issuance
        policy, independently of the requested duration. Each line has a key of
        its own, so a resend of the batch issues no pool units twice.

        Returns a summary with per-item results.
        """
        results = []
        successful = 0
        failed = 0

        for line, scan in enumerate(items):
            code = scan["code"]
            quantity = scan.get("quantity", 1)
            scan_item_id = scan.get("item_id")
            operation = scan["operation"]
            expected_return_at = scan.get("expected_return_at")

            # Prefer direct item_id lookup when available (avoids
            # mismatch when item was found by name search)
            lookup = None
            if scan_item_id:
                lookup = await self._lookup_by_item_id(scan_item_id, organization_id)
            if not lookup:
                lookup = await self.lookup_by_code(code, organization_id)
            if not lookup:
                results.append(
                    self._batch_result(
                        code, None, "none", False, f"No item found for code '{code}'"
                    )
                )
                failed += 1
                continue

            item, matched_field, matched_value = lookup

            try:
                if item.tracking_type == TrackingType.POOL:
                    # Pool item → issue
                    issuance, err = await self.issue_from_pool(
                        item_id=UUID(item.id),
                        user_id=user_id,
                        organization_id=organization_id,
                        issued_by=performed_by,
                        quantity=quantity,
                        reason=reason,
                        idempotency_key=_line_key(idempotency_key, line),
                    )
                    results.append(
                        self._batch_result(code, item, "issued", not err, err)
                    )
                    successful, failed = (
                        (successful + 1, failed)
                        if not err
                        else (successful, failed + 1)
                    )

                elif (
                    operation in ("permanent_assignment", "temporary_assignment")
                    and item.status == ItemStatus.AVAILABLE
                ):
                    # AVAILABLE only, deliberately. `assign_item_to_user`
                    # refuses anything else outright -- "reassignment is a
                    # chain-of-custody transfer, never an ordinary assignment"
                    # -- so admitting ASSIGNED here only produced a failed
                    # result with no custody data attached. An item someone
                    # already holds falls to the conflict branch below, which
                    # reports who holds it so the scanner can offer the
                    # transfer endpoint; that path closes the old record and
                    # opens its successor atomically, which a bare scan cannot.
                    assignment, err = await self.assign_item_to_user(
                        item_id=UUID(item.id),
                        user_id=user_id,
                        organization_id=organization_id,
                        assigned_by=performed_by,
                        assignment_type=(
                            AssignmentType.TEMPORARY
                            if operation == "temporary_assignment"
                            else AssignmentType.PERMANENT
                        ),
                        reason=reason,
                        expected_return_date=(
                            expected_return_at
                            if operation == "temporary_assignment"
                            else None
                        ),
                    )
                    results.append(
                        self._batch_result(code, item, operation, not err, err)
                    )
                    successful, failed = (
                        (successful + 1, failed)
                        if not err
                        else (successful, failed + 1)
                    )

                elif (
                    operation == "temporary_loan"
                    and item.status == ItemStatus.AVAILABLE
                ):
                    checkout, err = await self.checkout_item(
                        item_id=UUID(item.id),
                        user_id=user_id,
                        organization_id=organization_id,
                        checked_out_by=performed_by,
                        expected_return_at=expected_return_at,
                        reason=reason,
                    )
                    results.append(
                        self._batch_result(code, item, "temporary_loan", not err, err)
                    )
                    successful, failed = (
                        (successful + 1, failed)
                        if not err
                        else (successful, failed + 1)
                    )

                else:
                    conflict = await self._active_holding_conflict(
                        item, organization_id
                    )
                    results.append(
                        self._batch_result(
                            code,
                            item,
                            "none",
                            False,
                            f"Item is not available (status: {item.status.value})",
                            conflict=conflict,
                        )
                    )
                    failed += 1

            except Exception as e:
                results.append(self._batch_result(code, item, "none", False, str(e)))
                failed += 1

        return {
            "user_id": str(user_id),
            "total_scanned": len(items),
            "successful": successful,
            "failed": failed,
            "results": results,
        }

    # ============================================
    # Batch Return (scan-to-return)
    # ============================================

    @staticmethod
    def _batch_result(
        code: str,
        item,
        action: str,
        success: bool,
        error: Optional[str] = None,
        conflict: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        """Build a single result entry for distribution/return operations."""
        return {
            "code": code,
            "item_name": item.name if item else "Unknown",
            "item_id": item.id if item else "",
            "action": action,
            "success": success,
            "error": error,
            "conflict": conflict,
        }

    async def _active_holding_conflict(
        self, item: InventoryItem, organization_id: UUID | str
    ) -> Optional[Dict[str, Any]]:
        """Return structured custody data for an active individual holding."""
        assignment_result = await self.db.execute(
            select(ItemAssignment, User)
            .join(User, User.id == ItemAssignment.user_id)
            .where(ItemAssignment.organization_id == str(organization_id))
            .where(ItemAssignment.item_id == str(item.id))
            .where(ItemAssignment.is_active.is_(True))
            .order_by(ItemAssignment.assigned_date.desc())
            .limit(1)
        )
        row = assignment_result.first()
        if row:
            holding, holder = row
            return {
                "holder_id": holding.user_id,
                "holder_name": holder.display_name,
                "holding_type": "assignment",
                "record_id": holding.id,
                "held_since": holding.assigned_date,
                "expected_return_date": holding.expected_return_date,
            }
        checkout_result = await self.db.execute(
            select(CheckOutRecord, User)
            .join(User, User.id == CheckOutRecord.user_id)
            .where(CheckOutRecord.organization_id == str(organization_id))
            .where(CheckOutRecord.item_id == str(item.id))
            .where(CheckOutRecord.is_returned.is_(False))
            .order_by(CheckOutRecord.checked_out_at.desc())
            .limit(1)
        )
        checkout_row = checkout_result.first()
        if checkout_row:
            checkout, checkout_holder = checkout_row
            return {
                "holder_id": checkout.user_id,
                "holder_name": checkout_holder.display_name,
                "holding_type": "checkout",
                "record_id": checkout.id,
                "held_since": checkout.checked_out_at,
                "expected_return_date": checkout.expected_return_at,
            }
        return None

    async def transfer_item_holding(
        self,
        *,
        item_id: UUID,
        new_holder_id: UUID,
        current_holder_id: UUID,
        current_record_id: UUID,
        holding_type: str,
        return_condition: ItemCondition,
        transfer_reason: str,
        immediate: bool,
        organization_id: UUID | str,
        performed_by: UUID | str,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Return an item from one member and hand it to another, in one step.

        The old holding is closed by the same code as any other return, so the
        holder's return notice is received, they are notified, and their
        auto-archive check runs (INV2-27, owner decision 2026-12-16). An item
        that comes back poor or damaged is quarantined for maintenance instead
        of handed on: the result then carries no ``new_record_id``.
        """
        conflict = "Holding changed; rescan the item"
        try:
            # The order every return path takes its locks in: the notices, the
            # item, then the holding.
            await self._lock_open_return_notices(organization_id, item_id)
            item = await self._get_item_locked(item_id, organization_id)
            if not item or item.tracking_type != TrackingType.INDIVIDUAL:
                return None, "Individual item not found"
            if not await is_in_org(self.db, User, new_holder_id, organization_id):
                return None, "New holder not found"
            if str(new_holder_id) == str(current_holder_id):
                return None, "New holder must be different from current holder"

            old: ItemAssignment | CheckOutRecord | None
            new: ItemAssignment | CheckOutRecord | None = None
            error: Optional[str] = None
            if holding_type == "assignment":
                old = await self.db.scalar(
                    select(ItemAssignment)
                    .where(
                        ItemAssignment.id == str(current_record_id),
                        ItemAssignment.organization_id == str(organization_id),
                        ItemAssignment.item_id == str(item_id),
                        ItemAssignment.user_id == str(current_holder_id),
                        ItemAssignment.is_active.is_(True),
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
                if not old:
                    return None, conflict
                returned, error = await self.unassign_item(
                    item_id,
                    organization_id,
                    performed_by,
                    return_condition=return_condition,
                    return_notes=transfer_reason,
                    expected_user_id=current_holder_id,
                    assignment_id=current_record_id,
                    commit=False,
                )
            else:
                old = await self.db.scalar(
                    select(CheckOutRecord)
                    .where(
                        CheckOutRecord.id == str(current_record_id),
                        CheckOutRecord.organization_id == str(organization_id),
                        CheckOutRecord.item_id == str(item_id),
                        CheckOutRecord.user_id == str(current_holder_id),
                        CheckOutRecord.is_returned.is_(False),
                    )
                    .with_for_update()
                    .execution_options(populate_existing=True)
                )
                if not old:
                    return None, conflict
                returned, error = await self.checkin_item(
                    current_record_id,
                    organization_id,
                    performed_by,
                    return_condition,
                    damage_notes=transfer_reason,
                    commit=False,
                )
            if not returned:
                await self.db.rollback()
                return None, error or conflict

            quarantined = item.status != ItemStatus.AVAILABLE
            if not quarantined:
                if isinstance(old, ItemAssignment):
                    new, error = await self.assign_item_to_user(
                        item_id,
                        new_holder_id,
                        organization_id,
                        performed_by,
                        assignment_type=old.assignment_type,
                        reason=transfer_reason,
                        expected_return_date=old.expected_return_date,
                        commit=False,
                    )
                else:
                    new, error = await self.checkout_item(
                        item_id,
                        new_holder_id,
                        organization_id,
                        performed_by,
                        expected_return_at=old.expected_return_at,
                        reason=transfer_reason,
                        commit=False,
                    )
                if new is None:
                    await self.db.rollback()
                    return None, error or conflict

            old_record_id = str(old.id)
            new_record_id = str(new.id) if new is not None else None
            await log_audit_event(
                db=self.db,
                event_type=(
                    "inventory_item_transfer_quarantined"
                    if quarantined
                    else "inventory_item_transferred"
                ),
                event_category="inventory",
                severity="warning",
                event_data={
                    "item_id": str(item_id),
                    "old_record_id": old_record_id,
                    "new_record_id": new_record_id,
                    "old_holder_id": str(current_holder_id),
                    "new_holder_id": str(new_holder_id),
                    "holding_type": holding_type,
                    "return_condition": ItemCondition(return_condition).value,
                    "reason": transfer_reason,
                    "immediate": immediate,
                },
                user_id=str(performed_by),
                organization_id=str(organization_id),
            )
            await self.db.commit()
        except Exception as exc:
            await self.db.rollback()
            return None, str(exc)

        # After the commit, as in unassign_item: a failure here must not report
        # a transfer that is already saved as failed.
        try:
            from app.services.member_archive_service import check_and_auto_archive

            await check_and_auto_archive(
                self.db, str(current_holder_id), str(organization_id)
            )
        except Exception as e:
            logger.warning("Auto-archive check failed after transfer: {}", e)

        return {
            "item_id": str(item_id),
            "old_record_id": old_record_id,
            "new_record_id": new_record_id,
            "old_holder_id": str(current_holder_id),
            "new_holder_id": str(new_holder_id),
            "holding_type": holding_type,
            "quarantined": quarantined,
        }, None

    async def batch_return(
        self,
        user_id: UUID,
        organization_id: UUID | str,
        performed_by: UUID | str,
        items: List[Dict[str, Any]],
        notes: Optional[str] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """
        Process a batch of scanned items being returned by a member.
        Determines the correct return operation (unassign, check-in,
        or pool return) based on how the item is currently held.

        Each line has a key of its own, so a resend of the batch takes no
        pool units back twice.
        """
        results = []
        successful = 0
        failed = 0
        user_id_str = str(user_id)

        for line, scan in enumerate(items):
            code = scan["code"]
            condition_str = scan.get("return_condition", "good")
            damage_notes = scan.get("damage_notes")
            quantity = scan.get("quantity", 1)
            scan_item_id = scan.get("item_id")

            # Prefer direct item_id lookup when available
            lookup = None
            if scan_item_id:
                lookup = await self._lookup_by_item_id(scan_item_id, organization_id)
            if not lookup:
                lookup = await self.lookup_by_code(code, organization_id)
            if not lookup:
                results.append(
                    self._batch_result(
                        code, None, "none", False, f"No item found for code '{code}'"
                    )
                )
                failed += 1
                continue

            item, _, _ = lookup

            try:
                condition = ItemCondition(condition_str)
            except ValueError:
                results.append(
                    self._batch_result(
                        code,
                        item,
                        "none",
                        False,
                        f"Invalid return condition: '{condition_str}'",
                    )
                )
                failed += 1
                continue

            try:
                # Check if this item is assigned to the user
                if (
                    item.tracking_type == TrackingType.INDIVIDUAL
                    and item.assigned_to_user_id == user_id_str
                ):
                    success, err = await self.unassign_item(
                        item_id=UUID(item.id),
                        organization_id=organization_id,
                        returned_by=performed_by,
                        return_condition=condition,
                        return_notes=damage_notes or notes,
                        expected_user_id=user_id,
                    )
                    results.append(
                        self._batch_result(code, item, "unassigned", not err, err)
                    )
                    successful, failed = (
                        (successful + 1, failed)
                        if not err
                        else (successful, failed + 1)
                    )
                    continue

                # Check if checked out to this user. Deliberately not locked
                # here: checkin_item now locks the item first and only then
                # locks+re-validates this checkout row itself, which is the
                # correct order relative to review_return_request/
                # transfer_item_holding/unassign_item (item before holding
                # record). Locking it here first, before item, would put
                # this branch's lock order backwards again -- the very
                # inconsistency fixed on checkin_item itself. This read only
                # has to name which checkout row to hand off; a stale id
                # here is caught by checkin_item's own locked re-check.
                checkout_result = await self.db.execute(
                    select(CheckOutRecord)
                    .where(
                        CheckOutRecord.organization_id == str(organization_id),
                        CheckOutRecord.item_id == str(item.id),
                        CheckOutRecord.user_id == user_id_str,
                        CheckOutRecord.is_returned.is_(False),
                    )
                    .order_by(CheckOutRecord.checked_out_at.desc())
                    .limit(1)
                )
                checkout = checkout_result.scalar_one_or_none()
                if checkout:
                    success, err = await self.checkin_item(
                        checkout_id=UUID(checkout.id),
                        organization_id=organization_id,
                        checked_in_by=performed_by,
                        return_condition=condition,
                        damage_notes=damage_notes,
                    )
                    results.append(
                        self._batch_result(code, item, "checked_in", not err, err)
                    )
                    successful, failed = (
                        (successful + 1, failed)
                        if not err
                        else (successful, failed + 1)
                    )
                    continue

                # Check for pool issuance to this user. Not locked here for
                # the same reason as the checkout lookup above: return_to_pool
                # locks the item first and then locks+re-validates this
                # issuance row itself, and locking it here first would put
                # the order backwards. A stale id is caught by
                # return_to_pool's own locked re-check.
                if item.tracking_type == TrackingType.POOL:
                    # Asked before choosing the issuance: the first send may
                    # have closed it, and a resend must not fall through to
                    # the member's next one.
                    if await self._stock_request_made(
                        organization_id,
                        StockRequestKind.POOL_RETURN,
                        _line_key(idempotency_key, line),
                    ):
                        results.append(
                            self._batch_result(code, item, "returned_to_pool", True)
                        )
                        successful += 1
                        continue
                    issuance_result = await self.db.execute(
                        select(ItemIssuance)
                        .where(
                            ItemIssuance.organization_id == str(organization_id),
                            ItemIssuance.item_id == str(item.id),
                            ItemIssuance.user_id == user_id_str,
                            ItemIssuance.is_returned.is_(False),
                        )
                        .order_by(ItemIssuance.issued_at.desc(), ItemIssuance.id)
                    )
                    held = [
                        (str(row.id), row.quantity_issued)
                        for row in issuance_result.scalars().all()
                    ]
                    if held:
                        err = await self._return_across_issuances(
                            held,
                            quantity,
                            organization_id=organization_id,
                            returned_by=performed_by,
                            return_condition=condition,
                            return_notes=damage_notes or notes,
                            idempotency_key=_line_key(idempotency_key, line),
                        )
                        results.append(
                            self._batch_result(
                                code, item, "returned_to_pool", not err, err
                            )
                        )
                        successful, failed = (
                            (successful + 1, failed)
                            if not err
                            else (successful, failed + 1)
                        )
                        continue

                # Item not held by this user
                results.append(
                    self._batch_result(
                        code,
                        item,
                        "none",
                        False,
                        "Item is not assigned to, checked out by, or issued to this member",
                    )
                )
                failed += 1

            except Exception as e:
                results.append(self._batch_result(code, item, "none", False, str(e)))
                failed += 1

        return {
            "user_id": str(user_id),
            "total_scanned": len(items),
            "successful": successful,
            "failed": failed,
            "results": results,
        }

    async def _return_across_issuances(
        self,
        held: List[Tuple[str, int]],
        quantity: int,
        *,
        organization_id: UUID | str,
        returned_by: UUID | str,
        return_condition: ItemCondition,
        return_notes: Optional[str],
        idempotency_key: Optional[str],
    ) -> Optional[str]:
        """Take ``quantity`` units back from a member's open issuances of one item.

        A scan names the item, not the issue it came from, and two issues of
        one glove each are two gloves the member can hand back at once.
        ``held`` lists the issuances in the order to draw on them. Every part
        is one transaction, and the last carries the key, so a resend finds
        either the whole return or none of it.
        """
        total = sum(units for _, units in held)
        if quantity > total:
            return f"Cannot return {quantity} units; the member holds {total}"
        parts: List[Tuple[str, int]] = []
        left = quantity
        for issuance_id, units in held:
            if left <= 0:
                break
            take = min(left, units)
            parts.append((issuance_id, take))
            left -= take
        for index, (issuance_id, take) in enumerate(parts, start=1):
            last = index == len(parts)
            _, err = await self.return_to_pool(
                issuance_id=UUID(issuance_id),
                organization_id=organization_id,
                returned_by=returned_by,
                return_condition=return_condition,
                return_notes=return_notes,
                quantity_returned=take,
                commit=last,
                idempotency_key=idempotency_key if last else None,
            )
            if err:
                await self.db.rollback()
                return err
            if not last:
                await self.db.flush()
        return None

    # ============================================
    # Barcode Label Generation
    # ============================================

    async def build_label_specs(
        self,
        item_ids: List,
        organization_id,
        extra_lines: Optional[List[str]] = None,
        persist: bool = True,
    ) -> Tuple[List[LabelSpec], int]:
        """Fetch inventory items and map them to neutral ``LabelSpec`` objects
        for the shared renderer.

        When ``persist`` (the print path), any item still missing a barcode is
        assigned a canonical sequential one and committed, so the printed label
        matches what is stored. When ``persist`` is False (preview / the generic
        read-only path) nothing is written — a fallback identifier is shown.

        Returns (specs, auto_populated_count)."""
        items = []
        missing_ids = []
        for item_id in item_ids:
            item = await self.get_item_by_id(
                UUID(str(item_id)), UUID(str(organization_id))
            )
            if item:
                items.append(item)
            else:
                missing_ids.append(str(item_id))

        if missing_ids:
            logger.warning(
                "Label generation: {} of {} items not found or inaccessible: {}",
                len(missing_ids),
                len(item_ids),
                ", ".join(missing_ids[:10]),
            )

        if not items:
            raise ValueError("No valid items found for label generation")

        # Persist a canonical barcode for any straggler that still lacks one,
        # so the printed label matches what is stored on the item.
        auto_populated = 0
        if persist:
            for item in items:
                if not item.barcode or not sanitize_barcode_value(item.barcode):
                    item.barcode = await self._next_sequential_barcode(
                        item.organization_id
                    )
                    auto_populated += 1
            if auto_populated > 0:
                await self.db.commit()

        def printable_value(item) -> str:
            """Resolve the first non-empty Code128-compatible identifier."""
            value = printable_label_value(
                item.barcode, item.asset_tag, item.serial_number
            )
            if not value:
                raise ValueError(f"Item {item.id} has no printable barcode identifier")
            return value

        lines = extra_lines or []
        area_paths: Dict[str, str] = {}
        if "storage_area" in lines:
            areas = (
                (
                    await self.db.execute(
                        select(StorageArea).where(
                            StorageArea.organization_id == str(organization_id)
                        )
                    )
                )
                .scalars()
                .all()
            )
            area_paths = storage_area_paths(areas)
        show_asset_tag = LABEL_HIDE_ASSET_TAG not in lines
        show_serial = LABEL_HIDE_SERIAL_NUMBER not in lines
        show_name = LABEL_HIDE_NAME not in lines

        specs = [
            LabelSpec(
                name=item.name,
                barcode_value=printable_value(item),
                asset_tag=item.asset_tag if show_asset_tag else None,
                serial_number=item.serial_number if show_serial else None,
                show_name=show_name,
                extra=_build_extra_lines(item, extra_lines, area_paths) or None,
                record_id=str(item.id),
            )
            for item in items
        ]
        return specs, auto_populated

    # Statuses that mean the item is not physically the department's to shelve:
    # a member holds it, or its record says it is gone. Put-away refuses them
    # rather than quietly rewriting a custody or loss record from a shelf scan.
    _PUT_AWAY_BLOCKED = {
        ItemStatus.ASSIGNED: "assigned to a member — return it first",
        ItemStatus.CHECKED_OUT: "checked out — check it in first",
        ItemStatus.LOST: "marked lost — update its status first",
        ItemStatus.STOLEN: "marked stolen — update its status first",
        ItemStatus.RETIRED: "retired",
    }

    async def put_away_items(
        self,
        area_id: UUID | str,
        item_ids: Iterable[UUID | str],
        organization_id: UUID | str,
        barcode_scanned_by: Optional[UUID | str] = None,
    ) -> Optional[Dict[str, Any]]:
        """File scanned items under one storage area.

        Returns None when the area is not in the caller's organization. Item
        ids from another organization are counted in ``not_found`` and left
        alone. Each moved item also takes the area's location — inherited from
        the nearest ancestor that has one — so the item lists under the room
        its shelf is in; an area with no location leaves the item's as it was.

        ``barcode_scanned_by`` is set only by the barcode put-away endpoint: a
        barcode put-away counts as seeing each item it moved or found already
        there (owner decision, 2026-11-01), the same sighting an NFC put-away
        records. The NFC put-away and the shelf-audit move record their own tap
        and leave it unset, so no move is ever counted twice. A skipped item is
        not sighted, matching the NFC put-away, which refuses it before logging.

        A retried request records a second sighting for the same items, and
        that is harmless rather than merely tolerated: a sighting is evidence
        for a last-seen time, the report reads only the latest per item, and
        the retry moves nothing (every item is already here). The cost is one
        more "Seen on" line in the item's trail.
        """
        org_id = str(organization_id)
        area = await self.db.scalar(
            select(StorageArea).where(
                StorageArea.id == str(area_id),
                StorageArea.organization_id == org_id,
            )
        )
        if area is None:
            return None
        if not area.is_active:
            raise ValueError("This storage area is no longer active.")

        location_id = area.location_id
        seen = {area.id}
        parent_id = area.parent_id
        while location_id is None and parent_id and parent_id not in seen:
            seen.add(parent_id)
            parent = await self.db.scalar(
                select(StorageArea).where(
                    StorageArea.id == parent_id,
                    StorageArea.organization_id == org_id,
                )
            )
            if parent is None:
                break
            location_id = parent.location_id
            parent_id = parent.parent_id

        unique_ids = list(dict.fromkeys(str(i) for i in item_ids))
        rows = await self.db.execute(
            select(InventoryItem)
            .where(
                InventoryItem.id.in_(unique_ids),
                InventoryItem.organization_id == org_id,
            )
            # Locked, so the status checked below is still true when the move
            # is saved; in id order, so two batches cannot deadlock.
            .order_by(InventoryItem.id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        items = {item.id: item for item in rows.scalars().all()}

        moved: List[str] = []
        already_here: List[str] = []
        skipped: List[Dict[str, Any]] = []
        for item_id in unique_ids:
            item = items.get(item_id)
            if item is None:
                continue
            blocked = self._PUT_AWAY_BLOCKED.get(item.status)
            if blocked is None and not item.active:
                blocked = "retired"
            if blocked:
                skipped.append(
                    {"item_id": item.id, "name": item.name, "reason": blocked}
                )
                continue
            if item.storage_area_id == area.id and (
                location_id is None or item.location_id == location_id
            ):
                already_here.append(item.id)
                continue
            from_area_id = item.storage_area_id
            item.storage_area_id = area.id
            if location_id is not None:
                item.location_id = location_id
            moved.append(item.id)
            if barcode_scanned_by is not None:
                add_sighting(
                    self.db,
                    organization_id=org_id,
                    item_id=item.id,
                    action=InventoryNfcScanAction.BARCODE_PUT_AWAY,
                    seen_by=str(barcode_scanned_by),
                    storage_area_id=area.id,
                    from_storage_area_id=from_area_id,
                )

        if barcode_scanned_by is not None:
            for item_id in already_here:
                add_sighting(
                    self.db,
                    organization_id=org_id,
                    item_id=item_id,
                    action=InventoryNfcScanAction.BARCODE_PUT_AWAY,
                    seen_by=str(barcode_scanned_by),
                    storage_area_id=area.id,
                    from_storage_area_id=area.id,
                )

        if moved or (barcode_scanned_by is not None and already_here):
            await self.db.commit()
        return {
            "storage_area_id": area.id,
            "moved": moved,
            "already_here": already_here,
            "skipped": skipped,
            "not_found": len(unique_ids) - len(items),
        }

    async def mark_labels_printed(
        self,
        item_ids: List[UUID],
        organization_id: UUID | str,
        user_id: UUID | str,
    ) -> int:
        """Record that labels printed correctly for these items.

        Called when a quartermaster confirms the batch came off the printer,
        never on generation: a cancelled print dialog or a jammed roll would
        otherwise take items off the "needs a label" list with no label on
        them. Ids outside the caller's organization are ignored, as is an item
        with no printable identifier — it cannot be carrying a label.

        Returns how many items were marked.
        """
        unique_ids = list(dict.fromkeys(str(i) for i in item_ids))
        result = await self.db.execute(
            select(InventoryItem).where(
                InventoryItem.id.in_(unique_ids),
                InventoryItem.organization_id == str(organization_id),
            )
        )
        now = datetime.now(timezone.utc)
        marked = 0
        for item in result.scalars().all():
            if not printable_label_value(
                item.barcode, item.asset_tag, item.serial_number
            ):
                continue
            item.label_printed_at = now
            item.label_printed_by = str(user_id)
            # The item keeps only the latest print; this row is the history.
            self.db.add(
                InventoryLabelPrint(
                    organization_id=item.organization_id,
                    item_id=item.id,
                    printed_by=str(user_id),
                    printed_at=now,
                    label_value=printable_label_value(
                        item.barcode, item.asset_tag, item.serial_number
                    ),
                )
            )
            marked += 1
        await self.db.commit()
        logger.info(
            "Marked {} of {} inventory items as labelled (org {})",
            marked,
            len(unique_ids),
            organization_id,
        )
        return marked

    async def generate_barcode_labels(
        self,
        item_ids: List[UUID],
        organization_id: UUID | str,
        label_format: str = "letter",
        custom_width: Optional[float] = None,
        custom_height: Optional[float] = None,
        auto_rotate: Optional[bool] = None,
        extra_lines: Optional[List[str]] = None,
        symbology: str = SYMBOLOGY_CODE128,
        start_position: int = 1,
    ) -> Tuple[BytesIO, int]:
        """Generate a PDF of barcode labels for the given inventory items.

        Delegates rendering to the shared renderer (app.utils.label_renderer;
        the cross-module system lives in app.services.label_service). Returns
        (pdf_buffer, auto_populated_count)."""
        specs, auto_populated = await self.build_label_specs(
            item_ids, organization_id, extra_lines
        )
        pdf = render_labels(
            specs,
            label_format,
            custom_width,
            custom_height,
            auto_rotate,
            symbology=symbology,
            start_position=start_position,
        )
        return pdf, auto_populated

    # ------------------------------------------------------------------
    # Write-off requests
    # ------------------------------------------------------------------

    async def create_write_off_request(
        self,
        item_id: str,
        organization_id: str,
        requested_by: str,
        reason: str,
        description: str,
        clearance_id: Optional[str] = None,
        clearance_item_id: Optional[str] = None,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Create a write-off request for an inventory item.

        The item's row is locked so two requests for one item cannot both find
        none pending (pitfall #27).
        """
        try:
            item = await self._get_item_locked(item_id, organization_id)
            if not item:
                return None, "Item not found"

            if item.status == ItemStatus.RETIRED:
                return None, "Item is already retired"
            if item.status in (ItemStatus.LOST, ItemStatus.STOLEN):
                return None, f"Item is already marked {item.status.value}"
            if item.tracking_type == TrackingType.POOL:
                return None, _POOL_ITEM_NOT_WRITTEN_OFF

            pending = await self.db.scalar(
                select(WriteOffRequest.id)
                .where(
                    WriteOffRequest.item_id == str(item_id),
                    WriteOffRequest.organization_id == str(organization_id),
                    WriteOffRequest.status == WriteOffStatus.PENDING,
                )
                .limit(1)
                .with_for_update()
            )
            if pending:
                return None, "This item already has a write-off request pending"

            valid_reasons = {
                "lost",
                "damaged_beyond_repair",
                "obsolete",
                "stolen",
                "other",
            }
            if reason not in valid_reasons:
                return (
                    None,
                    f"Invalid reason. Must be one of: {', '.join(sorted(valid_reasons))}",
                )

            # INV-4 (XC-1): a client-supplied clearance must be in the caller's
            # org. clearance_item_id has no DB FK (a plain id column), so it can't
            # be validated by model here — it is bounded by the clearance's org.
            await assert_in_org(
                self.db,
                DepartureClearance,
                clearance_id,
                organization_id,
                allow_none=True,
                label="clearance",
            )

            write_off = WriteOffRequest(
                organization_id=organization_id,
                item_id=item_id,
                item_name=item.name,
                item_serial_number=item.serial_number,
                item_asset_tag=item.asset_tag,
                item_value=item.purchase_price,
                reason=reason,
                description=description,
                status=WriteOffStatus.PENDING,
                requested_by=requested_by,
                clearance_id=clearance_id,
                clearance_item_id=clearance_item_id,
            )
            self.db.add(write_off)
            await self.db.commit()
            await self.db.refresh(write_off)

            return {
                "id": write_off.id,
                "item_id": write_off.item_id,
                "item_name": write_off.item_name,
                "item_value": (
                    float(write_off.item_value)
                    if write_off.item_value is not None
                    else None
                ),
                "reason": write_off.reason,
                "description": write_off.description,
                "status": write_off.status.value,
                "created_at": (
                    write_off.created_at.isoformat() if write_off.created_at else None
                ),
            }, None

        except Exception as e:
            await self.db.rollback()
            logger.error(f"Failed to create write-off request: {e}")
            return None, str(e)

    async def get_write_off_requests(
        self,
        organization_id: str,
        status_filter: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """List write-off requests for the organization."""
        query = (
            select(WriteOffRequest)
            .where(WriteOffRequest.organization_id == organization_id)
            .options(
                selectinload(WriteOffRequest.requester),
                selectinload(WriteOffRequest.reviewer),
            )
            .order_by(WriteOffRequest.created_at.desc())
        )
        if status_filter:
            query = query.where(WriteOffRequest.status == WriteOffStatus(status_filter))

        result = await self.db.execute(query)
        rows = result.scalars().all()

        requests = []
        for wo in rows:
            requester_name = self._format_user_name(wo.requester) or None
            reviewer_name = self._format_user_name(wo.reviewer) or None

            detail = await self._write_off_item_detail(wo, organization_id)
            requests.append(
                {
                    "id": wo.id,
                    "item_id": wo.item_id,
                    "item_name": wo.item_name,
                    "item_serial_number": wo.item_serial_number,
                    "item_asset_tag": wo.item_asset_tag,
                    "item_value": (
                        float(wo.item_value) if wo.item_value is not None else None
                    ),
                    "reason": wo.reason,
                    "description": wo.description,
                    "status": wo.status.value,
                    "requested_by": wo.requested_by,
                    "requester_name": requester_name,
                    "reviewed_by": wo.reviewed_by,
                    "reviewer_name": reviewer_name,
                    "reviewed_at": (
                        wo.reviewed_at.isoformat() if wo.reviewed_at else None
                    ),
                    "review_notes": wo.review_notes,
                    "clearance_id": wo.clearance_id,
                    "created_at": wo.created_at.isoformat() if wo.created_at else None,
                    **detail,
                }
            )
        return requests

    async def _write_off_item_detail(
        self, wo: WriteOffRequest, organization_id: str
    ) -> Dict[str, Any]:
        """Return the live, safety-critical facts shown by the review dialog."""
        if not wo.item_id:
            return {}
        item = (
            await self.db.execute(
                select(InventoryItem).where(
                    InventoryItem.id == wo.item_id,
                    InventoryItem.organization_id == organization_id,
                )
            )
        ).scalar_one_or_none()
        if not item:
            return {"current_status": "deleted", "holder_signature": "deleted"}

        assignments = (
            (
                await self.db.execute(
                    select(ItemAssignment)
                    .where(
                        ItemAssignment.item_id == item.id,
                        ItemAssignment.is_active.is_(True),
                    )
                    .options(selectinload(ItemAssignment.user))
                )
            )
            .scalars()
            .all()
        )
        checkouts = (
            (
                await self.db.execute(
                    select(CheckOutRecord)
                    .where(
                        CheckOutRecord.item_id == item.id,
                        CheckOutRecord.is_returned.is_(False),
                    )
                    .options(selectinload(CheckOutRecord.user))
                )
            )
            .scalars()
            .all()
        )
        issuances = (
            (
                await self.db.execute(
                    select(ItemIssuance)
                    .where(
                        ItemIssuance.item_id == item.id,
                        ItemIssuance.is_returned.is_(False),
                    )
                    .options(selectinload(ItemIssuance.user))
                )
            )
            .scalars()
            .all()
        )
        holding_records: list[ItemAssignment | CheckOutRecord | ItemIssuance] = [
            *assignments,
            *checkouts,
            *issuances,
        ]
        holders = [r.user for r in holding_records if r.user]
        if item.assigned_to_user_id and not holders:
            holder = (
                await self.db.execute(
                    select(User).where(User.id == item.assigned_to_user_id)
                )
            ).scalar_one_or_none()
            if holder:
                holders.append(holder)
        holder_names = sorted(
            {self._format_user_name(user) or user.username for user in holders}
        )
        signature = ":".join(
            [
                # assigned_to_user_id is a String column, but an assignment made
                # earlier in the same session still holds the UUID object the
                # caller passed, so join() would raise on it.
                str(item.assigned_to_user_id) if item.assigned_to_user_id else "none",
                *(sorted(str(r.id) for r in assignments)),
                *(sorted(str(r.id) for r in checkouts)),
                *(sorted(str(r.id) for r in issuances)),
            ]
        )
        maintenance = (
            await self.db.execute(
                select(MaintenanceRecord)
                .where(
                    MaintenanceRecord.item_id == item.id,
                    MaintenanceRecord.is_completed.is_(False),
                )
                .order_by(MaintenanceRecord.created_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        charged = next(
            (
                r
                for r in issuances
                if getattr(r.charge_status, "value", r.charge_status) != "none"
            ),
            None,
        )
        org = (
            await self.db.execute(
                select(Organization).where(Organization.id == organization_id)
            )
        ).scalar_one()
        inventory_settings = (org.settings or {}).get("inventory", {})
        threshold = float(
            inventory_settings.get(
                "write_off_acknowledgement_threshold",
                (org.settings or {}).get("write_off_acknowledgement_threshold", 1000),
            )
        )
        replacement_value = (
            item.replacement_cost or item.current_value or item.purchase_price
        )
        replacement_float = (
            float(replacement_value) if replacement_value is not None else None
        )
        held = bool(assignments or checkouts or issuances or item.assigned_to_user_id)
        return {
            "current_holder": ", ".join(holder_names) if holder_names else None,
            "current_status": item.status.value,
            "replacement_value": replacement_float,
            # Read by the officer deciding the request, so words, not row ids.
            "clearance_record": (
                "Part of a departure clearance" if wo.clearance_id else None
            ),
            "linked_charge_record": (
                self._charge_in_words(charged) if charged else None
            ),
            "open_maintenance_record": (
                f"{maintenance.maintenance_type.value.replace('_', ' ').capitalize()}"
                f" — {maintenance.description or 'No description'}"
                if maintenance
                else None
            ),
            "active_assignment_count": len(assignments),
            "active_checkout_count": len(checkouts),
            "active_issuance_count": len(issuances),
            "acknowledgement_required": held
            or (replacement_float is not None and replacement_float > threshold),
            "acknowledgement_threshold": threshold,
            "holder_signature": signature,
        }

    @staticmethod
    def _charge_in_words(issuance: ItemIssuance) -> str:
        status = ChargeStatus(issuance.charge_status)
        if status is ChargeStatus.CHARGED:
            amount = issuance.charge_amount
            return "Charged" if amount is None else f"Charged ${amount:,.2f}"
        if status is ChargeStatus.WAIVED:
            return "Charge waived"
        return "Charge pending"

    async def review_write_off(
        self,
        write_off_id: str,
        organization_id: str,
        reviewed_by: str,
        decision: str,
        review_notes: Optional[str] = None,
        acknowledgement: bool = False,
        expected_item_status: Optional[str] = None,
        expected_holder_signature: Optional[str] = None,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """Approve or deny a write-off request. On approval, retire the item."""
        try:
            if decision not in ("approved", "denied"):
                return None, "Decision must be 'approved' or 'denied'"
            if not review_notes or not review_notes.strip():
                return None, "A review note is required"

            result = await self.db.execute(
                select(WriteOffRequest)
                .where(
                    WriteOffRequest.id == write_off_id,
                    WriteOffRequest.organization_id == organization_id,
                )
                .with_for_update()
            )
            wo = result.scalar_one_or_none()
            if not wo:
                return None, "Write-off request not found"

            if wo.status != WriteOffStatus.PENDING:
                return None, f"Request already {wo.status.value}"

            if decision == "approved":
                # Denying your own request only withdraws it, so that is
                # allowed; approving it would skip the second person.
                assert_different_person(
                    reviewed_by,
                    wo.requested_by,
                    action="approve",
                    record="write-off request",
                )
                # Serialize approval with item mutations; the client snapshot below
                # then acts as an optimistic precondition rather than stale UI data.
                if wo.item_id:
                    held = await self._get_item_locked(wo.item_id, organization_id)
                    if held and held.tracking_type == TrackingType.POOL:
                        return None, _POOL_ITEM_NOT_WRITTEN_OFF
                    if held and held.status in (ItemStatus.LOST, ItemStatus.STOLEN):
                        return None, f"Item is already marked {held.status.value}"
                live = await self._write_off_item_detail(wo, organization_id)
                if expected_item_status != live.get(
                    "current_status"
                ) or expected_holder_signature != live.get("holder_signature"):
                    return (
                        None,
                        "Item status or holder changed; refresh and review again",
                    )
                if live.get("acknowledgement_required") and not acknowledgement:
                    return (
                        None,
                        "Acknowledgement is required for a held or high-value item",
                    )

            now = datetime.now(timezone.utc)
            wo.status = WriteOffStatus(decision)
            wo.reviewed_by = reviewed_by
            wo.reviewed_at = now
            wo.review_notes = review_notes

            # On approval, mark the item as lost/retired
            if decision == "approved" and wo.item_id:
                item_result = await self.db.execute(
                    select(InventoryItem).where(
                        InventoryItem.id == wo.item_id,
                        InventoryItem.organization_id == organization_id,
                    )
                )
                item = item_result.scalar_one_or_none()
                if item and item.status != ItemStatus.RETIRED:
                    # Notify holders before the item leaves their possession,
                    # then close out their assignment/issuance records so the
                    # written-off item disappears from their equipment list.
                    await self._queue_retirement_notifications(
                        item, organization_id, performed_by=reviewed_by
                    )
                    await self._release_item_holders(item, organization_id)
                    await self._close_return_notices_for_write_off(
                        item, organization_id, reviewed_by, now
                    )
                    if wo.reason in ("lost", "stolen"):
                        item.status = (
                            ItemStatus.LOST
                            if wo.reason == "lost"
                            else ItemStatus.STOLEN
                        )
                    else:
                        item.status = ItemStatus.RETIRED
                        item.condition = ItemCondition.RETIRED
                        # As retire_item does: an inactive item drops out of
                        # the summary totals and the active lists.
                        item.active = False
                    item.notes = (item.notes or "") + (
                        f"\n[Write-off approved: {wo.reason.replace('_', ' ')}] "
                        f"{wo.description}"
                    )

            await self.db.commit()
            await self.db.refresh(wo)

            return {
                "id": wo.id,
                "item_id": wo.item_id,
                "item_name": wo.item_name,
                "status": wo.status.value,
                "reviewed_by": wo.reviewed_by,
                "reviewed_at": wo.reviewed_at.isoformat() if wo.reviewed_at else None,
                "review_notes": wo.review_notes,
            }, None

        except Exception as e:
            await self.db.rollback()
            logger.error(f"Failed to review write-off: {e}")
            return None, str(e)

    async def get_item_history(
        self,
        item_id: UUID,
        organization_id: UUID | str,
    ) -> List[Dict[str, Any]]:
        """Get unified history/activity timeline for an item.

        Merges assignment history, checkout records, pool issuances, and
        maintenance records into a single chronologically sorted list.
        """
        events: List[Dict[str, Any]] = []

        # --- Assignments ---
        asgn_result = await self.db.execute(
            select(ItemAssignment)
            .options(selectinload(ItemAssignment.user))
            .where(
                ItemAssignment.item_id == str(item_id),
                ItemAssignment.organization_id == str(organization_id),
            )
            .order_by(ItemAssignment.assigned_date.desc())
        )
        for a in asgn_result.scalars().all():
            user_name = self._format_user_name(a.user)
            events.append(
                {
                    "type": "assignment",
                    "id": a.id,
                    "date": _first_iso(a.assigned_date, a.created_at),
                    # Closed or not, this is the handing-over. The return is
                    # its own event below; naming it here too showed "Returned
                    # by" twice and never who the item had been given to.
                    "summary": f"Assigned to {user_name}",
                    "details": {
                        "user_name": user_name,
                        "assignment_type": self._enum_value(a.assignment_type),
                        "reason": a.assignment_reason,
                        "is_active": a.is_active,
                        "returned_at": (
                            a.returned_date.isoformat() if a.returned_date else None
                        ),
                        "return_condition": self._enum_value(a.return_condition),
                        "return_notes": a.return_notes,
                    },
                }
            )
            # If returned, add a separate return event
            if a.returned_date:
                events.append(
                    {
                        "type": "return",
                        "id": f"{a.id}_return",
                        "date": a.returned_date.isoformat(),
                        "summary": f"Returned by {user_name}",
                        "details": {
                            "user_name": user_name,
                            "return_condition": self._enum_value(a.return_condition),
                            "return_notes": a.return_notes,
                        },
                    }
                )

        # --- Checkouts ---
        co_result = await self.db.execute(
            select(CheckOutRecord)
            .options(selectinload(CheckOutRecord.user))
            .where(
                CheckOutRecord.item_id == str(item_id),
                CheckOutRecord.organization_id == str(organization_id),
            )
            .order_by(CheckOutRecord.checked_out_at.desc())
        )
        for c in co_result.scalars().all():
            user_name = self._format_user_name(c.user)
            events.append(
                {
                    "type": "checkout",
                    "id": c.id,
                    "date": _first_iso(c.checked_out_at, c.created_at),
                    "summary": f"Checked out by {user_name}",
                    "details": {
                        "user_name": user_name,
                        "reason": c.checkout_reason,
                        "expected_return": (
                            c.expected_return_at.isoformat()
                            if c.expected_return_at
                            else None
                        ),
                        "is_returned": c.is_returned,
                        "is_overdue": self.checkout_is_overdue(c),
                    },
                }
            )
            if c.checked_in_at:
                events.append(
                    {
                        "type": "checkin",
                        "id": f"{c.id}_checkin",
                        "date": c.checked_in_at.isoformat(),
                        "summary": f"Checked in by {user_name}",
                        "details": {
                            "user_name": user_name,
                            "return_condition": self._enum_value(c.return_condition),
                            "damage_notes": c.damage_notes,
                        },
                    }
                )

        # --- Pool issuances ---
        iss_result = await self.db.execute(
            select(ItemIssuance)
            .options(selectinload(ItemIssuance.user))
            .where(
                ItemIssuance.item_id == str(item_id),
                ItemIssuance.organization_id == str(organization_id),
            )
            .order_by(ItemIssuance.issued_at.desc())
        )
        for i in iss_result.scalars().all():
            user_name = self._format_user_name(i.user)
            # A partial return lowers quantity_issued, so what was handed out
            # is what is left plus what the notes say came back.
            handed_out = i.quantity_issued + sum(
                int(n) for n in _PARTIAL_RETURN_RE.findall(i.return_notes or "")
            )
            events.append(
                {
                    "type": "issuance",
                    "id": i.id,
                    "date": _first_iso(i.issued_at, i.created_at),
                    "summary": f"Issued {handed_out} to {user_name}",
                    "details": {
                        "user_name": user_name,
                        "quantity": handed_out,
                        "reason": i.issue_reason,
                        "is_returned": i.is_returned,
                    },
                }
            )
            if i.returned_at:
                events.append(
                    {
                        "type": "issuance_return",
                        "id": f"{i.id}_return",
                        "date": i.returned_at.isoformat(),
                        "summary": f"{user_name} returned {handed_out}",
                        "details": {
                            "user_name": user_name,
                            "quantity": handed_out,
                            "return_condition": self._enum_value(i.return_condition),
                            "return_notes": i.return_notes,
                        },
                    }
                )

        # --- Maintenance records ---
        maint_result = await self.db.execute(
            select(MaintenanceRecord)
            .where(
                MaintenanceRecord.item_id == str(item_id),
                MaintenanceRecord.organization_id == str(organization_id),
            )
            .order_by(MaintenanceRecord.created_at.desc())
        )
        for m in maint_result.scalars().all():
            mtype = self._enum_value(m.maintenance_type)
            events.append(
                {
                    "type": "maintenance",
                    "id": m.id,
                    "date": _first_iso(
                        m.completed_date, m.scheduled_date, m.created_at
                    ),
                    "summary": (
                        f"{mtype.replace('_', ' ').title()}"
                        f"{' — completed' if m.is_completed else ' — scheduled'}"
                    ),
                    "details": {
                        "maintenance_type": mtype,
                        "description": m.description,
                        "is_completed": m.is_completed,
                        "passed": m.passed,
                        "condition_after": self._enum_value(m.condition_after),
                        "notes": m.notes,
                    },
                }
            )

        # --- Label prints ---
        print_result = await self.db.execute(
            select(InventoryLabelPrint)
            .options(selectinload(InventoryLabelPrint.printer))
            .where(
                InventoryLabelPrint.item_id == str(item_id),
                InventoryLabelPrint.organization_id == str(organization_id),
            )
        )
        for p in print_result.scalars().all():
            printed_by = self._format_user_name(p.printer) if p.printer else None
            events.append(
                {
                    "type": "label_printed",
                    "id": p.id,
                    "date": p.printed_at.isoformat(),
                    "summary": (
                        f"Label printed by {printed_by}"
                        if printed_by
                        else "Label printed"
                    ),
                    "details": {
                        "user_name": printed_by,
                        "label_value": p.label_value,
                    },
                }
            )

        # Sort all events by date descending
        events.sort(key=lambda e: e["date"], reverse=True)
        return events

    # ------------------------------------------------------------------
    # Issuance Allowances
    # ------------------------------------------------------------------

    async def check_allowance(
        self,
        user_id: UUID,
        category_id: UUID,
        organization_id: UUID | str,
        role_id: Optional[UUID] = None,
    ) -> Dict[str, Any]:
        """Check how many more units a member can receive for a category."""
        # Find applicable allowance — role-specific first, then org-wide
        q = (
            select(IssuanceAllowance)
            .where(IssuanceAllowance.organization_id == str(organization_id))
            .where(IssuanceAllowance.category_id == str(category_id))
            .where(IssuanceAllowance.is_active.is_(True))
        )
        result = await self.db.execute(q)
        allowances = result.scalars().all()

        if not allowances:
            return {
                "max_quantity": -1,  # -1 means unlimited
                "issued_this_period": 0,
                "remaining": -1,
                "period_type": "none",
            }

        # Pick the most specific allowance (role match first)
        allowance = None
        for a in allowances:
            if role_id and a.role_id == str(role_id):
                allowance = a
                break
        if not allowance:
            for a in allowances:
                if not a.role_id:
                    allowance = a
                    break
        if not allowance:
            return {
                "max_quantity": -1,
                "issued_this_period": 0,
                "remaining": -1,
                "period_type": "none",
            }

        # Count issued this period
        period_start = None
        if allowance.period_type == "annual":
            period_start = await self._allowance_year_start(organization_id)
        # "career" and "one_time" have no start date

        # Get items in this category
        cat_items = await self.db.execute(
            select(InventoryItem.id).where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.category_id == str(category_id),
                InventoryItem.tracking_type == TrackingType.POOL,
            )
        )
        item_ids = [r[0] for r in cat_items.fetchall()]

        if not item_ids:
            return {
                "max_quantity": allowance.max_quantity,
                "issued_this_period": 0,
                "remaining": allowance.max_quantity,
                "period_type": allowance.period_type,
            }

        issued_q = select(
            func.coalesce(func.sum(ItemIssuance.quantity_issued), 0)
        ).where(
            ItemIssuance.organization_id == str(organization_id),
            ItemIssuance.user_id == str(user_id),
            ItemIssuance.item_id.in_(item_ids),
            # Owner decision 2026-12-23: a returned unit gives its place back.
            # A partial return already lowers quantity_issued on the open row.
            ItemIssuance.is_returned.is_(False),
        )
        if period_start:
            issued_q = issued_q.where(ItemIssuance.issued_at >= period_start)

        issued_result = await self.db.execute(issued_q)
        issued_count = int(issued_result.scalar() or 0)

        remaining = max(0, allowance.max_quantity - issued_count)
        return {
            "max_quantity": allowance.max_quantity,
            "issued_this_period": issued_count,
            "remaining": remaining,
            "period_type": allowance.period_type,
        }

    async def _allowance_year_start(self, organization_id: UUID | str) -> datetime:
        """The instant 1 January begins on the department's own calendar."""
        tz = await resolve_scheduling_timezone(self.db, organization_id)
        return local_day_start_utc(date(today_in(tz).year, 1, 1), tz)

    async def _get_primary_role_id(self, user_id, organization_id) -> Optional[UUID]:
        """Return the member's highest-priority position id, used to resolve
        which issuance allowance applies. Positions carry a ``priority`` so a
        member holding several roles is evaluated against their most senior
        one. The member's rank counts as the position of the same name.
        """
        user_id = str(user_id)
        primary = await self._primary_position_ids(str(organization_id), [user_id])
        return UUID(primary[user_id]) if user_id in primary else None

    async def _primary_position_ids(
        self, organization_id: str, user_ids: List[str]
    ) -> Dict[str, str]:
        """Each member's highest-priority position id, by user id.

        The one rule for which allowance applies, read by the issue check and
        by the impact planner's warning. Equal priorities settle on the id, so
        the two cannot pick differently.
        """
        rows = await self.db.execute(
            select(User.id, Position.id)
            .join(Position, member_holds_position())
            .where(
                User.id.in_(user_ids),
                User.organization_id == organization_id,
                Position.organization_id == organization_id,
            )
            .order_by(User.id, Position.priority.desc(), Position.id)
        )
        primary: Dict[str, str] = {}
        for uid, position_id in rows.all():
            primary.setdefault(uid, position_id)
        return primary

    async def _enforce_issuance_allowance(
        self, user_id, category_id, organization_id, quantity: int
    ) -> Optional[str]:
        """Return an error string if issuing *quantity* would exceed the
        member's allowance for the item's category, else None.

        A ``max_quantity`` of -1 from :meth:`check_allowance` means no cap is
        configured for the category, so issuance is unrestricted.
        """
        if not category_id:
            return None
        role_id = await self._get_primary_role_id(user_id, organization_id)
        info = await self.check_allowance(
            user_id, category_id, organization_id, role_id
        )
        if info["max_quantity"] == -1:
            return None
        if quantity > info["remaining"]:
            return (
                f"Issuance exceeds allowance: member has {info['remaining']} of "
                f"{info['max_quantity']} remaining for this category "
                f"({info['period_type']}), but {quantity} requested. "
                "An administrator can override this limit."
            )
        return None

    # ------------------------------------------------------------------
    # Bulk Issuance
    # ------------------------------------------------------------------

    async def bulk_issue_from_pool(
        self,
        item_id: UUID,
        targets: List[Dict[str, Any]],
        organization_id: UUID | str,
        issued_by: UUID | str,
        idempotency_key: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        """Issue a pool item to multiple members at once.

        Each member is their own change with a key of their own, so a resend
        completes the ones that failed and repeats none that went through.
        """
        results = []
        for line, target in enumerate(targets):
            user_id = target["user_id"]
            qty = target.get("quantity", 1)
            reason = target.get("issue_reason")

            issuance, error = await self.issue_from_pool(
                item_id=item_id,
                user_id=user_id,
                organization_id=organization_id,
                issued_by=issued_by,
                quantity=qty,
                reason=reason,
                idempotency_key=_line_key(idempotency_key, line),
            )
            if error:
                results.append({"user_id": user_id, "success": False, "error": error})
            else:
                results.append(
                    {
                        "user_id": user_id,
                        "success": True,
                        "issuance_id": issuance.id if issuance else None,
                    }
                )
        return results

    # ------------------------------------------------------------------
    # Size Variant Quick-Create
    # ------------------------------------------------------------------

    async def _known_colors(self, organization_id: UUID | str) -> List[str]:
        """The colour spellings this organization already stocks.

        Distinct over active items, which is both the vocabulary new writes fold
        into and the source for the list screen's colour filter. That filter
        previously derived its options from the page of items already loaded, so
        a colour first appearing on item 51 was unfilterable, and choosing one
        collapsed the dropdown to that colour alone — the filtered response was
        the only thing it had to build the list from.
        """
        result = await self.db.execute(
            select(InventoryItem.color)
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.color.isnot(None),
                InventoryItem.color != "",
                InventoryItem.active.is_(True),
            )
            .distinct()
        )
        seen: Dict[str, str] = {}
        for (value,) in result.all():
            settled = normalize_color(value)
            if settled is not None:
                seen.setdefault(settled.casefold(), settled)
        return sorted(seen.values(), key=str.casefold)

    async def get_item_colors(self, organization_id: UUID | str) -> List[str]:
        """Public wrapper for the colour filter's option list."""
        return await self._known_colors(organization_id)

    async def _find_variant_group_for_reuse(
        self,
        organization_id: UUID | str,
        base_name: str,
        category_id: Optional[str],
    ) -> Optional["ItemVariantGroup"]:
        """The active group this generator already built for this product.

        Matched on casefolded name plus category, because that is what a
        quartermaster means by "the same product" — and because group names are
        not unique, so an exact-case match would miss "Dept Polo" when the
        second run typed "dept polo".

        Locked for update: deciding whether to create is a read-then-write, and
        two admins generating at once would otherwise both read "no group" and
        both create one (CLAUDE.md pitfall #27). The lock closes that for every
        run after the first. On its own it cannot close the case where the
        group does not exist yet — there is no row to lock — so the caller
        (``create_size_variants``) locks the organization row, which always
        exists, before calling this: two simultaneous first runs for the same
        product now serialize on that lock instead of both observing "no
        group" here.
        """
        query = (
            select(ItemVariantGroup)
            .where(
                ItemVariantGroup.organization_id == str(organization_id),
                func.lower(ItemVariantGroup.name) == base_name.strip().casefold(),
                ItemVariantGroup.active.is_(True),
            )
            .order_by(ItemVariantGroup.created_at)
            .limit(1)
            .with_for_update()
        )
        if category_id is None:
            query = query.where(ItemVariantGroup.category_id.is_(None))
        else:
            query = query.where(ItemVariantGroup.category_id == category_id)
        result = await self.db.execute(query)
        item_variant_group: Optional["ItemVariantGroup"] = result.scalar_one_or_none()
        return item_variant_group

    async def _existing_variant_keys(
        self,
        organization_id: UUID | str,
        variant_group_id: Optional[str],
        base_name: str,
        category_id: Optional[str],
    ) -> Set[Tuple[str, str, str, str]]:
        """Identities of the items already stocked under this product.

        Keyed through ``_variant_key`` — the catalog's own collapsing key —
        rather than a comparison written a second time here. The two must agree:
        anything this considers distinct and the catalog considers identical
        becomes a duplicate line with summed stock, which is the bug the style
        axes were introduced to fix.

        A locking read, so the count this decides against is the committed one
        rather than the snapshot taken before the group was locked (CLAUDE.md
        pitfall #27).
        """
        query = select(InventoryItem).where(
            InventoryItem.organization_id == str(organization_id),
            InventoryItem.active.is_(True),
        )
        if variant_group_id:
            query = query.where(InventoryItem.variant_group_id == variant_group_id)
            result = await self.db.execute(query.with_for_update())
            return {self._variant_key(item) for item in result.scalars().all()}

        # Ungrouped generation still has a product: `_product_key` falls back to
        # category plus the name behind the " — " suffix. Narrow in SQL to the
        # category, then decide membership with `_product_key` itself — a LIKE
        # on the base name would also match a different product that merely
        # contains this one's name ("Polo" catching "Dept Polo").
        query = query.where(InventoryItem.variant_group_id.is_(None))
        if category_id is None:
            query = query.where(InventoryItem.category_id.is_(None))
        else:
            query = query.where(InventoryItem.category_id == category_id)

        target = f"nm:{category_id or ''}:{base_name.strip().casefold()}"
        result = await self.db.execute(query.with_for_update())
        return {
            self._variant_key(item)
            for item in result.scalars().all()
            if self._product_key(item) == target
        }

    async def create_size_variants(
        self,
        organization_id: UUID | str,
        created_by: UUID | str,
        base_name: str,
        sizes: List[str],
        colors: Optional[List[str]] = None,
        styles: Optional[List[str]] = None,
        create_variant_group: bool = True,
        **kwargs: Any,
    ) -> Tuple[List["InventoryItem"], Optional[str], int]:
        """Create pool items from a base name × sizes × colors × styles matrix.

        Idempotent: a combination already stocked under this product is skipped
        rather than duplicated, so re-running adds only what is missing.

        Returns (items_created, variant_group_id_or_None, skipped_count).
        """
        from app.models.inventory import StandardSize

        # Build the combination matrix: (size, color|None, style attributes).
        #
        # The style product runs ACROSS axes, never over the flat chip list.
        # Long Sleeve + Men's + Polo is a sleeve, a fit and a neckline — one
        # men's long-sleeve polo — and the old flat product turned that single
        # intent into three unrelated items nobody ordered. Two picks inside one
        # axis (short AND long sleeve) still multiply, which is the case the
        # flat product happened to get right.
        combos: List[Tuple[str, Optional[str], Optional[List[str]]]] = []

        # A generated size carries no serial number or inspection interval, so
        # a category that requires one cannot take it, as in create_item.
        refusal = await self._validate_category_requirements(kwargs, organization_id)
        if refusal:
            raise HTTPException(status_code=400, detail=refusal)

        style_combos = style_combinations(styles)
        # Fold each requested colour into the spelling the org already uses, so
        # a second run typing "navy" extends the existing "Navy" rather than
        # starting a rival spelling of it. Deduped after folding, because two
        # spellings collapse to one colour.
        color_list: List[Optional[str]] = [None]
        if colors:
            known = await self._known_colors(organization_id)
            folded: List[Optional[str]] = []
            for raw in colors:
                settled = canonical_color(raw, known)
                if settled is not None and settled not in folded:
                    folded.append(settled)
                    known.append(settled)
            color_list = folded or [None]

        for size in sizes:
            for color in color_list:
                for attributes in style_combos:
                    combos.append((size, color, attributes))

        # INV-4 (XC-1): the category/location/storage applied to every generated
        # item must belong to the caller's org (each is optional).
        await assert_in_org(
            self.db,
            InventoryCategory,
            kwargs.get("category_id"),
            organization_id,
            allow_none=True,
            label="category",
        )
        await assert_in_org(
            self.db,
            Location,
            kwargs.get("location_id"),
            organization_id,
            allow_none=True,
            label="location",
        )
        await assert_in_org(
            self.db,
            StorageArea,
            kwargs.get("storage_area_id"),
            organization_id,
            allow_none=True,
            label="storage area",
        )

        # Reuse the product this generator already built rather than starting a
        # second one. Running it twice used to succeed silently and create a
        # whole duplicate set under a second group with the same name, which
        # `_product_key` keys on — so the member saw two identically-named
        # products with the stock split between them, and fulfilment (which
        # narrows by variant_group_id) could not answer a request against one
        # from the other's shelf.
        #
        # Reusing also gives the department the "add 3XL to the polo we already
        # stock" route, which until now had no path at all.
        category_id = str(kwargs["category_id"]) if kwargs.get("category_id") else None
        variant_group_id: Optional[str] = None
        existing_group: Optional[ItemVariantGroup] = None
        if create_variant_group:
            # Serializes the "does this product already have a group"
            # decision on the organization row, which always exists --
            # closing the gap _find_variant_group_for_reuse's own FOR UPDATE
            # cannot close on its own: a group that does not exist yet has no
            # row to lock, so two simultaneous first runs for the same
            # product could otherwise both see "no group" and both create one
            # (CLAUDE.md pitfall #27). Mirrors ensure_member_folder's/
            # ensure_facility_folder's organization-row lock taken before
            # their own get-or-create existence check.
            await self.db.execute(
                select(Organization.id)
                .where(Organization.id == str(organization_id))
                .with_for_update()
            )
            existing_group = await self._find_variant_group_for_reuse(
                organization_id, base_name, category_id
            )

        if existing_group is not None:
            variant_group_id = existing_group.id
        elif create_variant_group:
            group = ItemVariantGroup(
                organization_id=str(organization_id),
                name=base_name,
                category_id=category_id,
                base_price=kwargs.get("purchase_price"),
                base_replacement_cost=kwargs.get("replacement_cost"),
                unit_of_measure=kwargs.get("unit_of_measure"),
                created_by=str(created_by),
                active=True,
            )
            self.db.add(group)
            await self.db.flush()
            variant_group_id = group.id

        # Identity of what is already on the shelf, through the SAME key the
        # catalog collapses on. A second hand-rolled comparison here is exactly
        # how a men's and a women's polo came to look like one variant.
        existing_keys = await self._existing_variant_keys(
            organization_id, variant_group_id, base_name, category_id
        )

        items_created: List[InventoryItem] = []
        skipped_count = 0

        for size, color, attributes in combos:
            # Sizes arrive as the stored codes ("l", "xxl", "one_size") because
            # that is what the size picker submits. Styles were already being
            # humanised here; sizes were not, so a coat came out named
            # "Structural Coat — l" everywhere the item name is shown.
            name_parts = [base_name, _size_label(size)]
            if color:
                name_parts.append(color)
            if attributes:
                # All attributes of one garment go in ONE trailing segment:
                # they describe a single shirt, and a segment each would read
                # "… — Long Sleeve — Men's — Polo" and push a long base name
                # toward the 255-char cap. `_product_base_name` splits on the
                # FIRST " — ", so the product name behind this is unaffected.
                name_parts.append(format_style_attributes(attributes) or "")
            item_name = " — ".join(part for part in name_parts if part)

            # Map size string to StandardSize enum if it matches
            std_size = None
            size_lower = size.lower()
            for member in StandardSize:
                if member.value == size_lower:
                    std_size = member
                    break

            # One authority for the style pair, shared with create_item and
            # update_item so this path cannot drift from those.
            style_fields: Dict[str, Any] = {"style_attributes": attributes}
            self._settle_style_fields(style_fields)

            combo_key = self._normalized_variant_key(
                size,
                color,
                ",".join(style_fields["style_attributes"] or []),
            )
            if combo_key in existing_keys:
                skipped_count += 1
                continue
            # Guards the request against itself as well as against the shelf:
            # `sizes` is deduped at the boundary, but two spellings of one
            # colour ("Navy", "navy") normalize to the same variant.
            existing_keys.add(combo_key)

            barcode = await self._next_sequential_barcode(organization_id)

            item = InventoryItem(
                organization_id=str(organization_id),
                name=item_name,
                barcode=barcode,
                size=size,
                standard_size=std_size,
                color=color,
                style=style_fields["style"],
                style_attributes=style_fields["style_attributes"],
                tracking_type=TrackingType.POOL,
                quantity=kwargs.get("quantity_per_variant", 0),
                quantity_issued=0,
                condition=ItemCondition.GOOD,
                status=ItemStatus.AVAILABLE,
                category_id=(
                    str(kwargs["category_id"]) if kwargs.get("category_id") else None
                ),
                replacement_cost=kwargs.get("replacement_cost"),
                purchase_price=kwargs.get("purchase_price"),
                # As create_item sets it, so the item counts in Total Value.
                current_value=kwargs.get("purchase_price"),
                unit_of_measure=kwargs.get("unit_of_measure"),
                location_id=(
                    str(kwargs["location_id"]) if kwargs.get("location_id") else None
                ),
                storage_area_id=(
                    str(kwargs["storage_area_id"])
                    if kwargs.get("storage_area_id")
                    else None
                ),
                station=kwargs.get("station"),
                notes=kwargs.get("notes"),
                variant_group_id=variant_group_id,
                created_by=str(created_by),
                active=True,
            )
            note_stock_change(item, StockMovementReason.ITEM_ADDED, actor_id=created_by)
            self.db.add(item)
            items_created.append(item)

        await record_creation_sightings(self.db, items_created, str(created_by))
        await self.db.commit()
        for item in items_created:
            await self.db.refresh(item)

        return items_created, variant_group_id, skipped_count

    # ------------------------------------------------------------------
    # Cost Recovery
    # ------------------------------------------------------------------

    async def update_issuance_charge(
        self,
        issuance_id: UUID,
        organization_id: UUID | str,
        charge_status: str,
        charge_amount: Optional[Decimal] = None,
        *,
        reason: Optional[str] = None,
        expected_amount: Optional[Decimal] = None,
        actor: User,
    ) -> Tuple[bool, Optional[str]]:
        """Set what a member is charged for an issuance, and audit it.

        An applied charge may be reversed or corrected, with a reason (INV2-63,
        owner decision 2026-12-16). The reason and the figures it replaced are
        kept in the audit log, written in the same transaction as the change.

        ``expected_amount`` is the applied charge the officer was shown. If the
        charge is another amount by now, nothing is saved and
        ``IssuanceChargeChangedError`` is raised: the reason was given for the
        charge on screen, not for the one that replaced it.
        """
        try:
            # Locked so the "was it already applied" check below is made on the
            # row this call changes, not on one another officer just charged.
            result = await self.db.execute(
                select(ItemIssuance)
                .where(ItemIssuance.id == str(issuance_id))
                .where(ItemIssuance.organization_id == str(organization_id))
                .options(selectinload(ItemIssuance.item))
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            issuance = result.scalar_one_or_none()
            if not issuance:
                return False, "Issuance record not found"

            new_status = ChargeStatus(charge_status)
            new_amount: Optional[Decimal] = None
            if new_status == ChargeStatus.CHARGED:
                new_amount = charge_amount
                if new_amount is None:
                    new_amount = self._amount_owed_for(issuance)
                if not new_amount or new_amount <= 0:
                    return False, (
                        "Enter an amount above $0 to charge. To bill nothing, "
                        "waive the charge instead."
                    )

            old_status = issuance.charge_status
            old_amount = issuance.charge_amount
            if old_status == new_status and old_amount == new_amount:
                return True, None

            was_applied = old_status == ChargeStatus.CHARGED
            reason = (reason or "").strip() or None
            if was_applied and not reason:
                return False, "Give a reason for changing a charge already applied"
            if was_applied and old_amount is not None and expected_amount is None:
                return False, "Send the amount of the charge being changed"
            if was_applied and old_amount is not None and expected_amount != old_amount:
                raise IssuanceChargeChangedError(old_amount)

            issuance.charge_status = new_status
            # Only a charge carries an amount: a waived or reversed one that
            # kept its old figure still read as money owed.
            issuance.charge_amount = new_amount

            await log_audit_event(
                db=self.db,
                event_type=(
                    "inventory_issuance_charge_changed"
                    if was_applied
                    else "inventory_issuance_charged"
                ),
                event_category="inventory",
                severity="warning" if was_applied else "info",
                event_data={
                    "issuance_id": str(issuance_id),
                    "charge_status": new_status.value,
                    "charge_amount": str(new_amount) if new_amount else None,
                    "previous_status": old_status.value if old_status else None,
                    "previous_amount": str(old_amount) if old_amount else None,
                    "reason": reason,
                },
                user_id=str(actor.id),
                username=actor.username,
                organization_id=str(organization_id),
            )
            await self.db.commit()
            return True, None
        except Exception:
            await self.db.rollback()
            raise

    @staticmethod
    def _amount_owed_for(issuance: ItemIssuance) -> Optional[Decimal]:
        """What the units on an issuance come to before an officer sets a figure.

        Units still out are worth what they are worth today, as the
        property-return letter, the reminders and the departure clearance say
        (LIFE-2, owner decision 2026-12-23). Units that came back damaged are
        billed at their cost on the day of issue. ``None`` when no figure is
        on file.
        """
        unit = (
            issuance.unit_cost_at_issuance
            if issuance.is_returned
            else unit_value(issuance.item)
        )
        return None if unit is None else unit * issuance.quantity_issued

    async def get_charges(
        self,
        organization_id: UUID | str,
        charge_status_filter: Optional[str] = None,
    ) -> Dict[str, Any]:
        """List issuances with charge-relevant info for admin charge management."""
        query = (
            select(ItemIssuance)
            .where(ItemIssuance.organization_id == str(organization_id))
            .where(ItemIssuance.charge_status != "none")
            .options(selectinload(ItemIssuance.item), selectinload(ItemIssuance.user))
            .order_by(ItemIssuance.created_at.desc())
        )

        if charge_status_filter:
            query = query.where(ItemIssuance.charge_status == charge_status_filter)

        result = await self.db.execute(query)
        issuances = list(result.scalars().all())

        items = []
        total_pending = Decimal("0.00")
        total_charged = Decimal("0.00")
        total_waived = 0

        for iss in issuances:
            user_name = self._format_user_name(iss.user)
            item_name = iss.item.name if iss.item else "Unknown"

            suggested = self._amount_owed_for(iss)
            cost = iss.charge_amount or suggested or Decimal("0")

            if iss.charge_status == "pending":
                total_pending += cost
            elif iss.charge_status == "charged":
                total_charged += iss.charge_amount or Decimal("0")
            elif iss.charge_status == "waived":
                total_waived += 1

            items.append(
                {
                    "issuance_id": iss.id,
                    "item_id": iss.item_id,
                    "item_name": item_name,
                    "user_id": iss.user_id,
                    "user_name": user_name,
                    "quantity_issued": iss.quantity_issued,
                    "issued_at": iss.issued_at,
                    "returned_at": iss.returned_at,
                    "is_returned": iss.is_returned,
                    "return_condition": (
                        iss.return_condition.value if iss.return_condition else None
                    ),
                    "unit_cost_at_issuance": iss.unit_cost_at_issuance,
                    "suggested_charge": suggested,
                    "charge_status": iss.charge_status,
                    "charge_amount": iss.charge_amount,
                }
            )

        return {
            "items": items,
            "total": len(items),
            "total_pending": total_pending,
            "total_charged": total_charged,
            "total_waived": total_waived,
        }

    # ------------------------------------------------------------------
    # Return Requests (member-initiated, QM-approved)
    # ------------------------------------------------------------------

    async def create_return_request(
        self,
        organization_id: UUID | str,
        requester_id: UUID | str,
        return_type: str,
        item_id: UUID,
        assignment_id: Optional[UUID] = None,
        issuance_id: Optional[UUID] = None,
        checkout_id: Optional[UUID] = None,
        quantity_returning: int = 1,
        reported_condition: str = "good",
        member_notes: Optional[str] = None,
    ) -> Tuple[Optional[ReturnRequest], Optional[str]]:
        """Create a member-initiated return request for quartermaster review."""
        # Validate the item exists and belongs to this org
        item_result = await self.db.execute(
            select(InventoryItem)
            .where(InventoryItem.id == str(item_id))
            .where(InventoryItem.organization_id == str(organization_id))
        )
        item = item_result.scalar_one_or_none()
        if not item:
            return None, "Item not found"

        # Bound client-supplied holding identifiers to this tenant before any
        # ownership lookup (and before reporting whether a holding is active).
        for model, value, label in (
            (ItemAssignment, assignment_id, "assignment"),
            (ItemIssuance, issuance_id, "issuance"),
            (CheckOutRecord, checkout_id, "checkout"),
        ):
            await assert_in_org(
                self.db, model, value, organization_id, allow_none=True, label=label
            )

        # Only a member who still physically holds this specific record may
        # notify the quartermaster.  Do not trust an item id by itself.
        holding: ItemAssignment | ItemIssuance | CheckOutRecord | None = None
        if return_type == "assignment" and assignment_id:
            holding = (
                await self.db.execute(
                    select(ItemAssignment).where(
                        ItemAssignment.id == str(assignment_id),
                        ItemAssignment.item_id == str(item_id),
                        ItemAssignment.user_id == str(requester_id),
                        ItemAssignment.is_active.is_(True),
                    )
                )
            ).scalar_one_or_none()
        elif return_type == "issuance" and issuance_id:
            holding = (
                await self.db.execute(
                    select(ItemIssuance).where(
                        ItemIssuance.id == str(issuance_id),
                        ItemIssuance.item_id == str(item_id),
                        ItemIssuance.user_id == str(requester_id),
                        ItemIssuance.is_returned.is_(False),
                    )
                )
            ).scalar_one_or_none()
            if (
                isinstance(holding, ItemIssuance)
                and quantity_returning > holding.quantity_issued
            ):
                return (
                    None,
                    f"Cannot return {quantity_returning}; only {holding.quantity_issued} remain issued",
                )
        elif return_type == "checkout" and checkout_id:
            holding = (
                await self.db.execute(
                    select(CheckOutRecord).where(
                        CheckOutRecord.id == str(checkout_id),
                        CheckOutRecord.item_id == str(item_id),
                        CheckOutRecord.user_id == str(requester_id),
                        CheckOutRecord.is_returned.is_(False),
                    )
                )
            ).scalar_one_or_none()
        if not holding:
            return None, "No matching active holding was found for this member"

        # One open notice per holding: a member can hold the same pool item
        # from two issuances and bring both back. The member's row is locked
        # first so that two taps of the button are judged one after the other,
        # and the notices are then read as they are now, not as this
        # transaction first saw them.
        await self.db.execute(
            select(User.id)
            .where(
                User.id == str(requester_id),
                User.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        noted_holding = {
            "assignment": ReturnRequest.assignment_id == str(assignment_id),
            "issuance": ReturnRequest.issuance_id == str(issuance_id),
            "checkout": ReturnRequest.checkout_id == str(checkout_id),
        }[return_type]
        duplicate = await self.db.execute(
            select(ReturnRequest.id)
            .where(
                ReturnRequest.organization_id == str(organization_id),
                ReturnRequest.requester_id == str(requester_id),
                ReturnRequest.item_id == str(item_id),
                ReturnRequest.status == ReturnRequestStatus.REQUESTED,
                noted_holding,
            )
            .limit(1)
            .with_for_update()
        )
        if duplicate.scalar_one_or_none():
            return None, "You already notified the quartermaster about this item"

        condition_enum = (
            ItemCondition(reported_condition)
            if reported_condition
            else ItemCondition.GOOD
        )
        type_enum = ReturnRequestType(return_type)

        request = ReturnRequest(
            organization_id=str(organization_id),
            requester_id=str(requester_id),
            return_type=type_enum,
            item_id=str(item_id),
            item_name=item.name,
            assignment_id=str(assignment_id) if assignment_id else None,
            issuance_id=str(issuance_id) if issuance_id else None,
            checkout_id=str(checkout_id) if checkout_id else None,
            quantity_returning=quantity_returning,
            reported_condition=condition_enum,
            member_notes=member_notes,
            status=ReturnRequestStatus.REQUESTED,
        )
        self.db.add(request)
        await self.db.commit()
        await self.db.refresh(request)
        return request, None

    async def get_return_requests(
        self,
        organization_id: UUID | str,
        status_filter: Optional[str | ReturnRequestStatus] = None,
        requester_id: UUID | str | None = None,
    ) -> List[ReturnRequest]:
        """List return requests, optionally filtered by status or requester."""
        query = (
            select(ReturnRequest)
            .where(ReturnRequest.organization_id == str(organization_id))
            .options(
                selectinload(ReturnRequest.requester),
                selectinload(ReturnRequest.reviewer),
            )
            .order_by(ReturnRequest.created_at.desc())
        )
        if status_filter:
            query = query.where(
                ReturnRequest.status == ReturnRequestStatus(status_filter)
            )
        if requester_id:
            query = query.where(ReturnRequest.requester_id == str(requester_id))

        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def review_return_request(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        reviewer_id: UUID | str,
        status: str,
        review_notes: Optional[str] = None,
        observed_condition: Optional[str] = None,
        verified_identifier: Optional[str] = None,
        received_quantity: Optional[int] = None,
        follow_up: str = "auto",
    ) -> Tuple[bool, Optional[str]]:
        """
        Deny a request, receive the item, or inspect gear received another way.

        A receipt is only accepted with an independent condition observation and,
        for serialized gear, a matching barcode/asset/serial identifier.  The hold,
        inventory state, inspection result, and follow-up are committed together.

        ``status="inspected"`` is the W39-5 follow-on: it completes a notice a
        direct return already marked ``received``, recording only the
        inspection (see ``_inspect_received_return``).
        """
        # Lock the request row itself: without this, a denial and a physical
        # receipt racing on the same REQUESTED request can both pass this
        # status check before either commits, so one review silently
        # overwrites the other's outcome (Pitfall #27). populate_existing so
        # the status checked below is the locked row's, not a copy this
        # session loaded before the lock.
        result = await self.db.execute(
            select(ReturnRequest)
            .where(ReturnRequest.id == str(request_id))
            .where(ReturnRequest.organization_id == str(organization_id))
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        req = result.scalar_one_or_none()
        if not req:
            return False, "Return request not found"

        if status == "inspected":
            if req.status != ReturnRequestStatus.RECEIVED:
                return (
                    False,
                    "Only a notice received through another return can be "
                    f"inspected; this one is {req.status.value}",
                )
            return await self._inspect_received_return(
                req,
                organization_id,
                reviewer_id,
                review_notes,
                observed_condition,
                follow_up,
            )

        if req.status != ReturnRequestStatus.REQUESTED:
            return False, f"Request is already {req.status.value}"

        req.reviewed_by = str(reviewer_id)
        req.reviewed_at = datetime.now(timezone.utc)
        req.review_notes = review_notes

        if status == "denied":
            req.status = ReturnRequestStatus.DENIED
            await self.db.commit()
            return True, None

        if not observed_condition:
            return False, "Observed condition is required during physical receipt"
        condition = ItemCondition(observed_condition)
        now = datetime.now(timezone.utc)
        item = await self._get_item_locked(UUID(str(req.item_id)), organization_id)
        if not item:
            return False, "Item not found"

        if item.tracking_type == TrackingType.INDIVIDUAL:
            # Case is ignored, as it is when the same code is looked up.
            entered = (verified_identifier or "").strip().casefold()
            valid = {
                str(v).strip().casefold()
                for v in (item.barcode, item.asset_tag, item.serial_number)
                if v
            }
            if not entered:
                return (
                    False,
                    "Barcode or asset verification is required for serialized items",
                )
            if entered not in valid:
                return (
                    False,
                    "Scanned barcode or asset identifier does not match this item",
                )
            qty = 1
        else:
            if received_quantity is None:
                return False, "Received quantity is required for pool items"
            qty = received_quantity
            if qty != req.quantity_returning:
                return False, "Received quantity must match the quantity being returned"

        req.status = ReturnRequestStatus.RECEIVED
        req.observed_condition = condition
        req.verified_identifier = verified_identifier
        req.received_quantity = qty
        note = f"Return request #{req.id[:8]} — {review_notes or ''}".strip()

        try:
            if req.return_type == ReturnRequestType.ASSIGNMENT:
                assignment = (
                    await self.db.execute(
                        select(ItemAssignment)
                        .where(
                            ItemAssignment.id == str(req.assignment_id),
                            ItemAssignment.organization_id == str(organization_id),
                            ItemAssignment.user_id == str(req.requester_id),
                            ItemAssignment.is_active.is_(True),
                        )
                        .with_for_update()
                    )
                ).scalar_one_or_none()
                if not assignment:
                    raise ValueError("Active assignment not found")
                assignment.is_active = False
                assignment.returned_date, assignment.returned_by = now, str(reviewer_id)
                assignment.return_condition, assignment.return_notes = condition, note
                item.assigned_to_user_id, item.assigned_date = None, None
            elif req.return_type == ReturnRequestType.CHECKOUT:
                checkout = (
                    await self.db.execute(
                        select(CheckOutRecord)
                        .where(
                            CheckOutRecord.id == str(req.checkout_id),
                            CheckOutRecord.organization_id == str(organization_id),
                            CheckOutRecord.user_id == str(req.requester_id),
                            CheckOutRecord.is_returned.is_(False),
                        )
                        .with_for_update()
                    )
                ).scalar_one_or_none()
                if not checkout:
                    raise ValueError("Active checkout not found")
                checkout.is_returned, checkout.is_overdue = True, False
                checkout.checked_in_at, checkout.checked_in_by = now, str(reviewer_id)
                checkout.return_condition, checkout.damage_notes = condition, note
            else:
                issuance = (
                    await self.db.execute(
                        select(ItemIssuance)
                        .where(
                            ItemIssuance.id == str(req.issuance_id),
                            ItemIssuance.organization_id == str(organization_id),
                            ItemIssuance.user_id == str(req.requester_id),
                            ItemIssuance.is_returned.is_(False),
                        )
                        .with_for_update()
                        .execution_options(populate_existing=True)
                    )
                ).scalar_one_or_none()
                if not issuance:
                    raise ValueError("Active issuance not found")
                if qty > issuance.quantity_issued:
                    raise ValueError(
                        f"Cannot receive {qty}; only {issuance.quantity_issued} remain issued"
                    )
                await self._return_units_to_stock(
                    issuance,
                    item,
                    str(organization_id),
                    qty,
                    condition,
                    str(reviewer_id),
                )
                item.quantity_issued = max(0, (item.quantity_issued or 0) - qty)
                if qty == issuance.quantity_issued:
                    issuance.is_returned = True
                    issuance.returned_at, issuance.returned_by = now, str(reviewer_id)
                    issuance.return_condition = condition
                    issuance.return_notes = _append_note(issuance.return_notes, note)
                else:
                    issuance.quantity_issued -= qty
                    issuance.return_notes = (
                        (issuance.return_notes or "")
                        + f"\nPartial return: {qty} — {note}"
                    ).strip()

            req.status = ReturnRequestStatus.INSPECTED
            unsafe = condition in _UNSAFE_RETURN_CONDITIONS
            # A pool row is a catalog entry for many physical units, not one of
            # them, so one member's damaged glove says nothing about the other
            # ninety-nine. Copying the observed condition onto the row used to
            # be merely wrong on the screen; with issuance now refusing an
            # unsafe status or condition, it would take the whole pool out of
            # service. The returned units are already out of the issuable
            # balance — they are written off rather than restored — and the
            # issuance row carries the condition that was observed.
            if item.tracking_type != TrackingType.POOL:
                item.condition = condition
                item.status = (
                    ItemStatus.IN_MAINTENANCE if unsafe else ItemStatus.AVAILABLE
                )

            await self._record_return_follow_up(
                req,
                item,
                condition,
                follow_up,
                note,
                organization_id,
                reviewer_id,
                issuance if req.return_type == ReturnRequestType.ISSUANCE else None,
            )
            req.status = ReturnRequestStatus.COMPLETED
            # The member hears of it and a departed member is archived, as
            # after a return taken at the counter.
            member_id = str(req.requester_id)
            await self._queue_inventory_notification(
                organization_id,
                member_id,
                {
                    ReturnRequestType.ASSIGNMENT: InventoryActionType.UNASSIGNED,
                    ReturnRequestType.CHECKOUT: InventoryActionType.CHECKED_IN,
                    ReturnRequestType.ISSUANCE: InventoryActionType.RETURNED,
                }[ReturnRequestType(req.return_type)],
                item,
                quantity=qty,
                performed_by=reviewer_id,
            )
            await self.db.commit()
        except (ValueError, SQLAlchemyError) as exc:
            await self.db.rollback()
            return False, str(exc)

        # The receipt is committed: a failure here must not report it as lost.
        try:
            from app.services.member_archive_service import check_and_auto_archive

            await check_and_auto_archive(self.db, member_id, str(organization_id))
        except Exception as e:
            logger.warning("Auto-archive check failed after a notice receipt: {}", e)
        return True, None

    async def _record_return_follow_up(
        self,
        req: ReturnRequest,
        item: InventoryItem,
        condition: ItemCondition,
        follow_up: str,
        note: str,
        organization_id: UUID | str,
        reviewer_id: UUID | str,
        issuance: Optional[ItemIssuance],
    ) -> None:
        """Open the follow-up an inspected return calls for, onto the notice.

        Shared by the receipt and by the inspection of a notice received
        another way, so the two cannot disagree about which condition needs
        which follow-up. Raises ``ValueError`` for a choice the return cannot
        take; the caller rolls back.
        """
        unsafe = condition in _UNSAFE_RETURN_CONDITIONS
        # W41-6: a write-off request names the item, not the returned
        # units, and approving it retires the item and releases every
        # holder. For a pool issuance that is the whole shelf and every
        # other member's issuance, so it is not offered there; "auto"
        # falls back to the maintenance follow-up a damaged pool return
        # already gets.
        pool_issuance = req.return_type == ReturnRequestType.ISSUANCE
        chosen = follow_up
        if chosen == "write_off" and pool_issuance:
            raise ValueError(
                "Write-off review is not available for pool issuances; "
                "choose maintenance or charge review"
            )
        if chosen == "auto":
            chosen = (
                "write_off"
                if condition == ItemCondition.OUT_OF_SERVICE and not pool_issuance
                else ("maintenance" if unsafe else "none")
            )
        if unsafe and chosen == "none":
            raise ValueError(
                "Damaged, poor, or out-of-service gear requires a follow-up"
            )
        now = datetime.now(timezone.utc)
        follow: Optional[MaintenanceRecord | WriteOffRequest] = None
        if chosen == "maintenance":
            follow = MaintenanceRecord(
                organization_id=str(organization_id),
                item_id=str(item.id),
                maintenance_type=MaintenanceType.REPAIR,
                scheduled_date=now.date(),
                condition_before=condition,
                description=note,
                notes=f"Member reported {req.reported_condition.value}; quartermaster observed {condition.value}",
                is_completed=False,
                created_by=str(reviewer_id),
            )
        elif chosen == "write_off":
            follow = WriteOffRequest(
                organization_id=str(organization_id),
                item_id=str(item.id),
                item_name=item.name,
                item_serial_number=item.serial_number,
                item_asset_tag=item.asset_tag,
                item_value=item.purchase_price,
                reason=WriteOffReason.DAMAGED_BEYOND_REPAIR,
                description=note,
                status=WriteOffStatus.PENDING,
                requested_by=str(reviewer_id),
            )
        elif chosen == "charge_review":
            if req.return_type != ReturnRequestType.ISSUANCE or issuance is None:
                raise ValueError("Charge review is only available for pool issuances")
            # One issuance carries one charge. Reopening an applied one from
            # here would take it back with no reason and no audit entry
            # (INV2-63), and leaving it would lose this return's review.
            if issuance.charge_status == ChargeStatus.CHARGED:
                raise ValueError(
                    "A charge is already applied to this issuance. Reverse it "
                    "under Charges first, then send this return to charge review."
                )
            issuance.charge_status = ChargeStatus.PENDING
        if follow:
            self.db.add(follow)
            await self.db.flush()
            req.follow_up_id = follow.id
        req.follow_up_type = None if chosen == "none" else chosen

    async def _inspect_received_return(
        self,
        req: ReturnRequest,
        organization_id: UUID | str,
        inspector_id: UUID | str,
        review_notes: Optional[str],
        observed_condition: Optional[str],
        follow_up: str,
    ) -> Tuple[bool, Optional[str]]:
        """Complete a notice a direct return marked ``received`` (W39-5).

        The gear already came back through Return, a check-in or a pool
        return, and that path closed the holding and moved the stock. This
        records only the inspection the notice was waiting for -- the observed
        condition, the officer's notes and the follow-up -- and never touches
        the holding, ``quantity`` or ``quantity_issued`` again. The one item
        change it makes is the safety one a receipt makes: a serialized item
        found unsafe while it is still on the shelf is taken out of service,
        so a damaged helmet cannot be issued on the strength of the counter's
        earlier "good". Gear that has already gone out again is left to the
        follow-up record rather than pulled out from under its new holder.

        The notice has no inspector column, so ``reviewed_by``/``reviewed_at``
        move to the inspector -- on a completed notice they name whoever
        completed it, as they do after a receipt -- and the receipt's actor is
        written into the preserved "Received through ..." note first.

        Called with the notice already locked; the item is locked after it,
        the order every return path in this file takes.
        """
        if not observed_condition:
            return False, "Observed condition is required to inspect a return"
        condition = ItemCondition(observed_condition)
        try:
            item = await self._get_item_locked(UUID(str(req.item_id)), organization_id)
            if not item:
                raise ValueError("Item not found")

            issuance = None
            if req.return_type == ReturnRequestType.ISSUANCE and req.issuance_id:
                issuance = (
                    await self.db.execute(
                        select(ItemIssuance)
                        .where(
                            ItemIssuance.id == str(req.issuance_id),
                            ItemIssuance.organization_id == str(organization_id),
                            ItemIssuance.user_id == str(req.requester_id),
                        )
                        .with_for_update()
                        .execution_options(populate_existing=True)
                    )
                ).scalar_one_or_none()

            receipt_note = req.review_notes
            if req.reviewed_by:
                receiver = (
                    await self.db.execute(
                        select(User).where(
                            User.id == str(req.reviewed_by),
                            User.organization_id == str(organization_id),
                        )
                    )
                ).scalar_one_or_none()
                if receiver:
                    receipt_note = _append_note(
                        receipt_note, f"Received by {receiver.display_name}."
                    )
            notes = (review_notes or "").strip()
            inspection_note = f"Inspected: {condition.value.replace('_', ' ')}" + (
                f" -- {notes}" if notes else ""
            )
            follow_up_note = f"Return request #{req.id[:8]} inspection" + (
                f" -- {notes}" if notes else ""
            )

            await self._record_return_follow_up(
                req,
                item,
                condition,
                follow_up,
                follow_up_note,
                organization_id,
                inspector_id,
                issuance,
            )

            if (
                condition in _UNSAFE_RETURN_CONDITIONS
                and item.tracking_type != TrackingType.POOL
                and item.status == ItemStatus.AVAILABLE
                and item.assigned_to_user_id is None
            ):
                item.condition = condition
                item.status = ItemStatus.IN_MAINTENANCE

            req.observed_condition = condition
            req.review_notes = _append_note(receipt_note, inspection_note)
            req.reviewed_by = str(inspector_id)
            req.reviewed_at = datetime.now(timezone.utc)
            req.status = ReturnRequestStatus.COMPLETED
            await self.db.commit()
            return True, None
        except (ValueError, SQLAlchemyError) as exc:
            await self.db.rollback()
            return False, str(exc)

    # ------------------------------------------------------------------
    # Issuance History (all issuances for a member, active + returned)
    # ------------------------------------------------------------------

    async def get_user_issuance_history(
        self,
        user_id: UUID,
        organization_id: UUID | str,
    ) -> List[ItemIssuance]:
        """Get all issuance records (active + returned) for a user."""
        result = await self.db.execute(
            select(ItemIssuance)
            .where(ItemIssuance.user_id == str(user_id))
            .where(ItemIssuance.organization_id == str(organization_id))
            .options(selectinload(ItemIssuance.item))
            .order_by(ItemIssuance.issued_at.desc())
        )
        return list(result.scalars().all())

    # ------------------------------------------------------------------
    # Low Stock & Overdue Alerts
    # ------------------------------------------------------------------

    async def _in_date_lot_totals(
        self, organization_id: str, item_ids: List[str]
    ) -> Dict[str, int]:
        """Ready units per item, counting only lots that have not expired.

        One row per item that has *any* lot at all, so membership in the result
        is what marks an item as lot-stocked. That distinction carries the
        weight: an item whose lots have all expired must read as zero ready
        units, not fall back to an ``InventoryItem.quantity`` column that lot
        bookkeeping never touches.

        Expired and recalled lots are excluded because the equipment-check
        swap refuses them — they are not stock anyone can put on a truck, and
        counting them would paper over the shortage (``_usable_lot``).
        """
        if not item_ids:
            return {}
        today = await resolve_org_today(self.db, organization_id)
        result = await self.db.execute(
            select(
                InventoryLot.inventory_item_id,
                func.coalesce(
                    func.sum(
                        case(
                            (
                                self._usable_lot(organization_id, today),
                                InventoryLot.quantity,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
            )
            .where(
                InventoryLot.organization_id == organization_id,
                InventoryLot.inventory_item_id.in_(item_ids),
            )
            .group_by(InventoryLot.inventory_item_id)
        )
        return {item_id: int(total) for item_id, total in result.all()}

    async def ready_shelf_stock(
        self, organization_id: str, items: List[InventoryItem]
    ) -> Tuple[Dict[str, Tuple[int, bool]], Set[str]]:
        """Ready shelf units and lot-ledger flags by item, plus medical item IDs."""
        item_ids = [item.id for item in items]
        lot_totals = await self._in_date_lot_totals(organization_id, item_ids)
        medical = await self._medical_item_ids(organization_id, item_ids)
        stock = {
            item.id: (
                (
                    0
                    if item.apparatus_only and item.id in medical
                    else lot_totals.get(item.id, item.quantity or 0)
                ),
                item.id in lot_totals,
            )
            for item in items
        }
        return stock, medical

    async def _issuable_units(
        self, organization_id: str, items: Sequence[InventoryItem]
    ) -> Dict[str, int]:
        """Units of each item that could be handed out now, by item id.

        The same answer :meth:`issue_from_pool` gives: nothing from an
        inactive item or one whose status or condition it refuses, the
        in-date lots of a lot-stocked item, and ``quantity`` alone otherwise —
        issuing already decrements it, so subtracting ``quantity_issued``
        would count every issued unit twice.
        """
        lot_totals = await self._in_date_lot_totals(
            organization_id,
            [i.id for i in items if i.tracking_type == TrackingType.POOL],
        )
        units: Dict[str, int] = {}
        for item in items:
            if (
                not item.active
                or item.status in _UNISSUABLE_STATUSES
                or item.condition in _UNISSUABLE_CONDITIONS
            ):
                units[item.id] = 0
            elif item.tracking_type == TrackingType.POOL:
                units[item.id] = max(0, lot_totals.get(item.id, item.quantity or 0))
            else:
                units[item.id] = 1 if item.status == ItemStatus.AVAILABLE else 0
        return units

    async def get_low_stock_items_for_alerts(
        self,
        organization_id: UUID | str,
        item_types: Optional[Iterable[ItemType]] = None,
        exclude_item_types: Optional[Iterable[ItemType]] = None,
    ) -> List[Tuple[InventoryItem, int, bool]]:
        """Items at or below their reorder point, as (item, on_hand, from_lots).

        On-hand is read from stock lots for any item that has them, and from
        ``InventoryItem.quantity`` for the rest. The two are separate ledgers —
        adding a lot does not touch ``quantity`` — so a consumable stocked
        purely through lots (which is what the supply-officer screens create)
        could sit at zero ready units without ever tripping this alert, and one
        whose ``quantity`` was never maintained could trip it every day.

        Lots past their expiration do not count toward on-hand: the swap
        refuses them, so they are not stock anyone can use, and counting them
        would hide exactly the shortage that most needs ordering.

        ``from_lots`` tells the caller which ledger the number came from, so an
        alert can say so rather than appear to contradict the item's own
        quantity field.

        ``exclude_item_types`` carves a domain out, for the gear list's low-stock
        filter. It is applied to the loaded rows rather than in SQL: an
        uncategorized item belongs to gear, and ``category_id NOT IN (...)``
        drops a NULL category, so the SQL form would hide exactly the items
        nobody filed.

        ``item_types`` narrows to one domain (e.g. the medical-supplies
        summary) — omitted, this scans the whole org, which is what the
        low-stock alert email needs. Filtering on ``reorder_point IS NOT
        NULL`` first keeps the candidate set to only the items that can ever
        be "low," so this has no need for — and no risk of — a page-size cap
        the way a plain items listing would.
        """
        query = (
            select(InventoryItem)
            .where(InventoryItem.organization_id == str(organization_id))
            .where(InventoryItem.active.is_(True))
            .where(InventoryItem.reorder_point.isnot(None))
            .options(selectinload(InventoryItem.category))
        )
        if item_types:
            query = query.where(
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(organization_id, set(item_types))
                )
            )
        result = await self.db.execute(query)
        candidates = list(result.scalars().all())
        if exclude_item_types:
            excluded = set(exclude_item_types)
            candidates = [
                item
                for item in candidates
                if getattr(item.category, "item_type", None) not in excluded
            ]
        if not candidates:
            return []

        ready = await self.ready_on_hand(str(organization_id), candidates)

        low: List[Tuple[InventoryItem, int, bool]] = []
        for item in candidates:
            on_hand, from_lots = ready[item.id]
            if self.is_at_or_below_reorder_point(on_hand, item.reorder_point):
                low.append((item, on_hand, from_lots))

        low.sort(key=lambda row: row[1])
        return low

    async def ready_on_hand(
        self, organization_id: str, items: List[InventoryItem]
    ) -> Dict[str, Tuple[int, bool]]:
        """Ready units per item, as ``{item_id: (on_hand, from_lots)}``.

        The one definition of shelf stock that both the daily low-stock alert
        and the equipment-check auto-reorder read, so the two can never
        disagree about whether an item is low. See
        ``get_low_stock_items_for_alerts`` for why lot-stocked items are
        counted from in-date lots and never from ``quantity``.
        """
        breakdown = await self.stock_breakdown(organization_id, items)
        return {
            item_id: (parts["shelf"] + parts["apparatus"], parts["from_lots"])
            for item_id, parts in breakdown.items()
        }

    async def stock_breakdown(
        self, organization_id: str, items: List[InventoryItem]
    ) -> Dict[str, Dict[str, Any]]:
        """Where each item's ready stock is: ``{item_id: {shelf, apparatus,
        uncounted, from_lots}}``.

        ``shelf`` is the stock-room figure (in-date lots, or ``quantity`` for
        an item stocked without lots). ``apparatus`` is the in-date stock on
        the trucks, and is counted for **medical supplies only**: the
        department decided (2026-10-16) that a medical supply is low when the
        department as a whole is short, not when one shelf is, because units
        on a truck are as usable as units in the cabinet. Gear keeps judging
        the shelf, so its alerts and reorders are unchanged. ``uncounted`` is
        how many truck positions entered the figure at their target because
        no crew has counted them yet.

        ``ready_on_hand`` sums shelf and apparatus from here, so the low-stock
        list, its alert email and the automatic reorder all read one number.

        A medical supply marked ``apparatus_only`` has no stock room, so any
        retained shelf lots or column quantity do not count toward ready stock.
        """
        shelf_stock, medical = await self.ready_shelf_stock(organization_id, items)
        aboard = await self.apparatus_ready_stock(organization_id, sorted(medical))
        result: Dict[str, Dict[str, Any]] = {}
        for item in items:
            shelf, from_lots = shelf_stock[item.id]
            truck = aboard.get(str(item.id), {"quantity": 0, "uncounted": 0})
            result[item.id] = {
                "shelf": shelf,
                "apparatus": truck["quantity"],
                "uncounted": truck["uncounted"],
                "from_lots": from_lots,
            }
        return result

    async def _medical_item_ids(
        self, organization_id: str, item_ids: List[str]
    ) -> Set[str]:
        """The ids among these that are medical supplies, org-scoped."""
        if not item_ids:
            return set()
        rows = await self.db.execute(
            select(InventoryItem.id)
            .join(InventoryCategory, InventoryCategory.id == InventoryItem.category_id)
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.id.in_([str(i) for i in item_ids]),
                InventoryCategory.item_type.in_(list(MEDICAL_ITEM_TYPES)),
            )
        )
        return {str(i) for i in rows.scalars().all()}

    async def apparatus_ready_stock(
        self, organization_id: str, item_ids: List[str]
    ) -> Dict[str, Dict[str, int]]:
        """In-date units of each item aboard the apparatus.

        ``{item_id: {"quantity": units, "uncounted": positions}}``, summed over
        every position on an active checklist template linked to the item.
        How each position counts is ``_ready_positions``'s rule.
        """
        totals: Dict[str, Dict[str, int]] = {}
        for _position, item_id, units, uncounted in await self._ready_positions(
            organization_id, item_ids
        ):
            entry = totals.setdefault(item_id, {"quantity": 0, "uncounted": 0})
            entry["quantity"] += units
            if uncounted:
                entry["uncounted"] += 1
        return totals

    async def uncounted_positions(
        self, organization_id: str, item_ids: List[str]
    ) -> Dict[str, List[Tuple[str, Optional[str]]]]:
        """``{item_id: [positions]}`` for the positions no crew has counted.

        The positions ``apparatus_ready_stock`` tallies as ``uncounted``, by
        the same rule, so the list a screen offers to count holds exactly the
        positions its "uncounted" figure says there are.
        """
        found: Dict[str, List[Tuple[str, Optional[str]]]] = {}
        for position_id, item_id, _units, uncounted in await self._ready_positions(
            organization_id, item_ids
        ):
            if uncounted:
                found.setdefault(item_id, []).append(position_id)
        return found

    async def item_ids_with_uncounted_positions(
        self, organization_id: str, item_types: Iterable[ItemType]
    ) -> List[str]:
        """Items of ``item_types`` carried on a position nobody has counted.

        ``uncounted_positions`` decides, so this cannot come to disagree with
        the per-row figure.
        """
        org = str(organization_id)
        carried = (
            await self.db.scalars(
                select(InventoryItem.id)
                .join(
                    InventoryCategory,
                    InventoryCategory.id == InventoryItem.category_id,
                )
                .where(
                    InventoryItem.organization_id == org,
                    InventoryCategory.organization_id == org,
                    InventoryCategory.item_type.in_(list(item_types)),
                )
            )
        ).all()
        if not carried:
            return []
        found = await self.uncounted_positions(org, [str(i) for i in carried])
        return sorted(found)

    async def _ready_positions(
        self, organization_id: str, item_ids: List[str]
    ) -> List[Tuple[Tuple[str, Optional[str]], str, int, bool]]:
        """``(position, item_id, in-date units, uncounted)`` per position.

        ``position`` is (checklist item id, apparatus id). The apparatus is
        given only on a checklist several share, where each truck carries its
        own stock at that item (EC2-49).

        Every position linked to one of the items on a published checklist, or
        on the published version of one being edited (EC2-41). A position counts the way ``EquipmentCheckService._on_truck``
        does — its in-stock deployed lots where it has any, else the last
        count, else the position's target, since an uncounted position is
        assumed full until a crew says otherwise (``uncounted`` marks those, so
        a screen can say the figure includes them). Expired and recalled
        units are left out, exactly as such shelf lots are: a crew cannot use
        them either.
        """
        ids = [str(i) for i in item_ids]
        if not ids:
            return []
        org = str(organization_id)
        # Imported here: the truck stock and readiness services import this one.
        from app.services.published_checklists import (
            PublishedChecklists,
            in_supply_use,
            linked_to,
            only,
        )
        from app.services.truck_stock_service import TruckPosition, TruckStockService

        found = (
            await self.db.execute(
                select(
                    CheckTemplateItem,
                    EquipmentCheckTemplate.id,
                    EquipmentCheckTemplate.apparatus_id,
                )
                .join(
                    CheckTemplateCompartment,
                    CheckTemplateCompartment.id == CheckTemplateItem.compartment_id,
                )
                .join(
                    EquipmentCheckTemplate,
                    EquipmentCheckTemplate.id == CheckTemplateCompartment.template_id,
                )
                .where(
                    linked_to(ids),
                    EquipmentCheckTemplate.organization_id == org,
                    in_supply_use(),
                )
            )
        ).all()
        placed = [
            row
            for row in only(
                await PublishedChecklists(self.db).as_published(
                    [(item, str(tid)) for item, tid, _ in found]
                ),
                found,
            )
            if str(row[0].inventory_item_id) in ids
        ]
        if not placed:
            return []
        today = await resolve_org_today(self.db, org)
        aboard = await TruckStockService(self.db).expand(
            org, [(item, str(tid), on) for item, tid, on in placed]
        )
        recalled = await self.recalled_lot_keys(
            org,
            {
                *ids,
                *(
                    str(lot.inventory_item_id)
                    for held in aboard.values()
                    for position in held
                    for lot in position.deployed_lots
                    if lot.inventory_item_id
                ),
            },
        )

        counted: List[Tuple[Tuple[str, Optional[str]], str, int, bool]] = []
        for position in (p for item, _, _ in placed for p in aboard[str(item.id)]):
            item_id = str(position.inventory_item_id)
            truck = (
                str(position.apparatus_id)
                if isinstance(position, TruckPosition)
                else None
            )
            key = ((str(position.id), truck), item_id)
            lots = [lot for lot in position.deployed_lots if lot.quantity > 0]
            if lots:
                in_date = sum(
                    int(lot.quantity)
                    for lot in lots
                    if (lot.expiration_date is None or lot.expiration_date >= today)
                    and (
                        str(lot.inventory_item_id or item_id),
                        lot_key(lot.lot_number),
                    )
                    not in recalled
                )
                counted.append((*key, in_date, False))
                continue
            # The position's own date and lot cover every unit when no lot is
            # recorded; past the date, or under a recall, nothing aboard is
            # usable.
            expires = position.expiration_date if position.has_expiration else None
            if expires is not None and expires < today:
                counted.append((*key, 0, False))
                continue
            if (
                position.lot_number
                and (item_id, lot_key(position.lot_number)) in recalled
            ):
                counted.append((*key, 0, False))
                continue
            if position.quantity_on_truck is not None:
                counted.append((*key, int(position.quantity_on_truck), False))
                continue
            # Par, as _target_quantity resolves it: the larger of the two.
            target = max(
                position.required_quantity or 0, position.expected_quantity or 0
            )
            counted.append((*key, int(target), bool(target)))
        return counted

    @staticmethod
    def is_at_or_below_reorder_point(
        on_hand: int, reorder_point: Optional[int]
    ) -> bool:
        """At or below, not strictly below: the reorder point is the last
        quantity the department is willing to hold before ordering."""
        if reorder_point is None:
            return False
        return on_hand <= reorder_point

    # ------------------------------------------------------------------
    # Stock Lots (ready replacement stock with lot # + expiration)
    # ------------------------------------------------------------------

    async def _get_item(
        self, item_id: str, organization_id: str
    ) -> Optional[InventoryItem]:
        """Fetch an item scoped to the organization."""
        item: Optional[InventoryItem] = await self.db.scalar(
            select(InventoryItem).where(
                InventoryItem.id == item_id,
                InventoryItem.organization_id == organization_id,
            )
        )
        return item

    async def category_in_domain(
        self,
        category_id: Optional[str],
        organization_id: str,
        item_types: Iterable[ItemType],
        for_update: bool = False,
    ) -> bool:
        """Is this category one of ``item_types``, in this organization?

        Fails closed: an unresolvable or uncategorized id is not in the
        domain. A medical-only officer reaching for a uniform category must be
        refused, and so must one reaching for a category that does not exist.

        ``for_update``, off by default, makes this a locking read (Pitfall
        #27) for the one caller that needs it: retire_item's post-lock
        domain re-check. Locking the item row does not lock this category
        row, and the caller's own earlier preflight check already opened
        this transaction's REPEATABLE READ snapshot -- so a plain read here
        would still answer from before a concurrent reclassification of the
        *category itself* (as opposed to the item's category_id, which the
        item lock does protect), no matter how late in the transaction it
        runs. Every other caller is a stateless preflight with nothing of
        its own to lock, so a plain read stays the default.
        """
        if not category_id:
            return False
        stmt = select(InventoryCategory.id).where(
            InventoryCategory.id == str(category_id),
            InventoryCategory.organization_id == organization_id,
            InventoryCategory.item_type.in_(list(item_types)),
        )
        if for_update:
            stmt = stmt.with_for_update()
        found = await self.db.scalar(stmt)
        return found is not None

    async def name_in_domain(
        self,
        name: str,
        organization_id: str,
        item_types: Iterable[ItemType],
    ) -> bool:
        """Does ``name`` match an item or a category filed under ``item_types``?

        Compared through ``normalize_name`` — case, punctuation and spacing
        aside — the way the catalog reconciles hand-typed supply names, so
        "gauze pads 4x4" is the box filed as "Gauze Pads, 4x4". Used where a
        record is named rather than linked, so that naming a medical supply
        without its id is refused the way linking it is.
        """
        wanted = normalize_name(name or "")
        if not wanted:
            return False
        types = list(item_types)
        # Normalization is not expressible in SQL, so the domain's names are
        # read and compared here; the domain is one department's catalog.
        item_names = await self.db.execute(
            select(InventoryItem.name)
            .join(
                InventoryCategory,
                InventoryCategory.id == InventoryItem.category_id,
            )
            .where(
                InventoryItem.organization_id == organization_id,
                InventoryCategory.organization_id == organization_id,
                InventoryCategory.item_type.in_(types),
            )
        )
        if any(normalize_name(n) == wanted for n in item_names.scalars()):
            return True
        category_names = await self.db.execute(
            select(InventoryCategory.name).where(
                InventoryCategory.organization_id == organization_id,
                InventoryCategory.item_type.in_(types),
            )
        )
        return any(normalize_name(n) == wanted for n in category_names.scalars())

    async def item_in_domain(
        self,
        item_id: str,
        organization_id: str,
        item_types: Iterable[ItemType],
    ) -> bool:
        """Is this item filed under a category in ``item_types``?"""
        found = await self.db.scalar(
            select(InventoryItem.id)
            .join(
                InventoryCategory,
                InventoryCategory.id == InventoryItem.category_id,
            )
            .where(
                InventoryItem.id == str(item_id),
                InventoryItem.organization_id == organization_id,
                InventoryCategory.organization_id == organization_id,
                InventoryCategory.item_type.in_(list(item_types)),
            )
        )
        return found is not None

    async def items_in_domain(
        self,
        item_ids: Iterable[str],
        organization_id: str,
        item_types: Iterable[ItemType],
    ) -> Set[str]:
        """Which of these item ids are filed under a category in ``item_types``?

        Bulk counterpart of ``item_in_domain`` — validating a whole delivery
        one line at a time cost one query per line; this resolves every id in
        a single query, so a request near the schema's 200-entry cap is one
        round trip instead of two hundred.
        """
        ids = {str(i) for i in item_ids}
        if not ids:
            return set()
        result = await self.db.execute(
            select(InventoryItem.id)
            .join(
                InventoryCategory,
                InventoryCategory.id == InventoryItem.category_id,
            )
            .where(
                InventoryItem.id.in_(ids),
                InventoryItem.organization_id == organization_id,
                InventoryCategory.organization_id == organization_id,
                InventoryCategory.item_type.in_(list(item_types)),
            )
        )
        return set(result.scalars().all())

    async def lot_in_domain(
        self,
        lot_id: str,
        organization_id: str,
        item_types: Iterable[ItemType],
    ) -> bool:
        """Is this stock lot attached to an item in ``item_types``?"""
        lot = await self._get_lot(lot_id, organization_id)
        if not lot:
            return False
        return await self.item_in_domain(
            lot.inventory_item_id, organization_id, item_types
        )

    async def _items_in_domain_locked(
        self,
        item_ids: Iterable[str],
        organization_id: str,
        item_types: Iterable[ItemType],
    ) -> bool:
        """Lock these items, then re-check their domain against current rows.

        The domain-scoped routes (medical_supplies.py) check membership in a
        preflight before calling a mutation. Between that read and the write,
        a broad ``inventory.manage`` caller can move the item to another
        category, or change the category's ``item_type``, and a medical-only
        manager would then edit an item outside the domain their permission
        grants (MSUP-25). This is ``retire_item``'s recheck generalized:
        lock the item rows (in id order, so two bulk receipts cannot
        deadlock each other), so their ``category_id`` cannot change under
        us, then read each category with a locking read — the preflight
        already opened this transaction's REPEATABLE READ snapshot, and a
        plain read would answer from before a concurrent reclassification of
        the category row itself.

        Fails closed: a missing item, or any item outside the domain, is
        ``False``.
        """
        ids = sorted({str(i) for i in item_ids})
        if not ids:
            return True
        result = await self.db.execute(
            select(InventoryItem.id, InventoryItem.category_id)
            .where(
                InventoryItem.id.in_(ids),
                InventoryItem.organization_id == str(organization_id),
            )
            .order_by(InventoryItem.id)
            .with_for_update()
        )
        rows = result.all()
        if len(rows) != len(ids):
            return False
        types = list(item_types)
        for category_id in sorted({str(r.category_id) for r in rows if r.category_id}):
            if not await self.category_in_domain(
                category_id, str(organization_id), types, for_update=True
            ):
                return False
        return all(r.category_id for r in rows)

    async def _get_lot(
        self, lot_id: str, organization_id: str, *, for_update: bool = False
    ) -> Optional[InventoryLot]:
        """Fetch a lot scoped to the organization, optionally locking its row."""
        query = select(InventoryLot).where(
            InventoryLot.id == lot_id,
            InventoryLot.organization_id == organization_id,
        )
        if for_update:
            query = query.with_for_update().execution_options(populate_existing=True)
        lot: Optional[InventoryLot] = await self.db.scalar(query)
        return lot

    async def get_lot_locked(
        self, lot_id: str, organization_id: str
    ) -> Optional[InventoryLot]:
        """A lot re-read under lock, its item locked before it.

        An issue holds the item while it waits for a lot, and writing the
        stock ledger's row takes a lock on the item, so a path that held only
        the lot would deadlock with it. A lot never changes items, so which
        item to lock can be read without a lock.
        """
        found = await self._get_lot(lot_id, organization_id)
        if found is None:
            return None
        await self.db.execute(
            select(InventoryItem.id)
            .where(
                InventoryItem.id == found.inventory_item_id,
                InventoryItem.organization_id == organization_id,
            )
            .with_for_update()
        )
        lot: Optional[InventoryLot] = await self.db.scalar(
            select(InventoryLot)
            .where(
                InventoryLot.id == lot_id,
                InventoryLot.organization_id == organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        return lot

    async def list_lots(self, item_id: str, organization_id: str) -> List[InventoryLot]:
        """List all stock lots for an item, soonest-to-expire first.

        Each is marked ``recalled`` where an active recall names its number:
        such a lot still holds units, but they are not stock.
        """
        result = await self.db.execute(
            select(InventoryLot)
            .where(
                InventoryLot.inventory_item_id == item_id,
                InventoryLot.organization_id == organization_id,
            )
            .order_by(
                InventoryLot.expiration_date.is_(None),
                InventoryLot.expiration_date.asc(),
            )
        )
        lots = list(result.scalars().all())
        recalled = await self.recalled_lot_keys(organization_id, [item_id])
        for lot in lots:
            lot.recalled = (str(item_id), lot_key(lot.lot_number)) in recalled
        return lots

    async def list_stock_movements(
        self, item_id: str, organization_id: str, *, skip: int = 0, limit: int = 25
    ) -> Tuple[List[Dict[str, Any]], int]:
        """An item's stock ledger, newest first, with the names it refers to."""
        scope = (
            InventoryStockMovement.item_id == item_id,
            InventoryStockMovement.organization_id == organization_id,
        )
        total = await self.db.scalar(
            select(func.count(InventoryStockMovement.id)).where(*scope)
        )
        result = await self.db.execute(
            select(InventoryStockMovement)
            .where(*scope)
            .options(
                selectinload(InventoryStockMovement.member),
                selectinload(InventoryStockMovement.actor),
            )
            .order_by(InventoryStockMovement.moved_at.desc(), InventoryStockMovement.id)
            .offset(skip)
            .limit(limit)
        )
        return [
            {
                "id": row.id,
                "lot_id": row.lot_id,
                "lot_number": row.lot_number,
                "reason": row.reason,
                "quantity_before": row.quantity_before,
                "quantity_after": row.quantity_after,
                "member_name": row.member.display_name if row.member else None,
                "actor_name": row.actor.display_name if row.actor else None,
                "detail": row.detail,
                "moved_at": row.moved_at,
            }
            for row in result.scalars().all()
        ], total or 0

    async def _carry_forward_column_stock(
        self, organization_id: str, item_ids: List[str], created_by: Optional[str]
    ) -> None:
        """Move an item's ``quantity`` into a lot before its first lot exists.

        Stock lives in one ledger or the other, never both: once an item has
        any lot, ``_in_date_lot_totals`` reports it as lot-stocked and every
        reader stops consulting ``InventoryItem.quantity``. So the moment a
        supply officer records the first delivery against an item that was
        being counted in the column, whatever was on the shelf becomes
        invisible — the item reads as zero ready units, low-stock alerts fire
        against a full cupboard, and issuing refuses stock that is there.

        The carried units become an undated lot, which is what they are: an
        opening balance with no lot number and no expiry, because the column
        never recorded either. It is created only for items that have no lot
        yet, so it happens once per item and never doubles a count.
        """
        if not item_ids:
            return

        # Pitfall #27, and this is the read-then-write it warns about: two
        # deliveries recorded against the same item in the same moment both
        # saw no lot, both read the same positive `quantity`, and both copied
        # it into an opening-balance lot — doubling the stock on hand and
        # letting the department issue units that are not there.
        #
        # Lock every target item first, unconditionally, and decide from the
        # refreshed quantity only after the lock is held — not the other way
        # around. Filtering `quantity > 0` in the locking SELECT's WHERE
        # clause (an earlier version of this method did) locks nothing for a
        # row that reads 0 *at that instant*: a concurrent quantity edit
        # raising it to a positive value moments later takes no lock,
        # commits freely, and is never revisited here (this call already
        # decided, correctly at the time, that the item had nothing to
        # carry). The edit's units then sit in `quantity` forever unread,
        # because the lot this call creates for the *other* items makes
        # every reader stop consulting the column for lot-stocked items in
        # the same request — orphaning a positive balance no reader will
        # ever look at again.
        #
        # populate_existing=True is required, not cosmetic — see
        # _get_item_locked's docstring for the mechanism. add_lot loads this
        # same item, unlocked, immediately before calling this method (its
        # only caller that does); without this, a quantity edit committed in
        # that window is invisible here even though the WHERE clause itself
        # sees it.
        result = await self.db.execute(
            select(InventoryItem)
            .where(
                InventoryItem.id.in_(item_ids),
                InventoryItem.organization_id == organization_id,
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )
        items = [
            item
            for item in result.scalars().all()
            if item.quantity and item.quantity > 0
        ]
        if not items:
            return

        # Locking too, for the same reason the count in a capacity check has
        # to be: under REPEATABLE READ a plain SELECT answers from the
        # snapshot this transaction took at its *first* read, which predates
        # the lock acquired above, so it would not see the lot the winner just
        # committed.
        lotted = await self.db.execute(
            select(InventoryLot.inventory_item_id)
            .where(
                InventoryLot.organization_id == organization_id,
                InventoryLot.inventory_item_id.in_([str(i.id) for i in items]),
            )
            .with_for_update()
        )
        already = {str(row) for row in lotted.scalars().all()}
        for item in items:
            if str(item.id) in already:
                continue
            opening_lot = InventoryLot(
                organization_id=organization_id,
                inventory_item_id=str(item.id),
                created_by=created_by,
                quantity=item.quantity,
                notes="Opening balance carried from the item's stock count.",
            )
            for row in (item, opening_lot):
                note_stock_change(
                    row, StockMovementReason.MOVED_TO_LOTS, actor_id=created_by
                )
            self.db.add(opening_lot)
            item.quantity = 0

    async def add_lot(
        self,
        item_id: str,
        organization_id: str,
        data: Dict[str, Any],
        created_by: Optional[str] = None,
        required_item_types: Optional[Iterable[ItemType]] = None,
        idempotency_key: Optional[str] = None,
    ) -> Optional[InventoryLot]:
        """Add a ready-stock lot to an item.

        ``required_item_types``: see ``_items_in_domain_locked``; a miss
        returns ``None``, the same as an unknown item.
        ``idempotency_key``: a resend answers with the lot already added.
        """
        claim, prior = await self._claim_stock_request(
            organization_id, StockRequestKind.DELIVERY, idempotency_key, item_id
        )
        if prior is not None:
            lots = await self._lots_by_ids(prior, organization_id)
            return lots[0] if lots else None
        if required_item_types is not None and not await self._items_in_domain_locked(
            [item_id], organization_id, required_item_types
        ):
            await self._release_stock_request(claim)
            return None
        item = await self._get_item(item_id, organization_id)
        if not item:
            await self._release_stock_request(claim)
            return None

        await self._carry_forward_column_stock(
            organization_id, [str(item.id)], created_by
        )

        lot = InventoryLot(
            id=generate_uuid(),
            organization_id=organization_id,
            inventory_item_id=item_id,
            created_by=created_by,
            **data,
        )
        note_stock_change(lot, StockMovementReason.LOT_ADDED, actor_id=created_by)
        self.db.add(lot)
        await self._settle_stock_request(claim, [str(lot.id)])
        await self.db.commit()
        await self.db.refresh(lot)
        return lot

    async def _lots_by_ids(
        self, lot_ids: List[str], organization_id: str
    ) -> List[InventoryLot]:
        """The lots a delivery made, in its order; one since deleted is left out."""
        rows = (
            (
                await self.db.execute(
                    select(InventoryLot).where(
                        InventoryLot.id.in_(lot_ids),
                        InventoryLot.organization_id == organization_id,
                    )
                )
            )
            .scalars()
            .all()
        )
        by_id = {str(lot.id): lot for lot in rows}
        return [by_id[lot_id] for lot_id in lot_ids if lot_id in by_id]

    async def add_lots_bulk(
        self,
        organization_id: str,
        entries: List[Dict[str, Any]],
        created_by: Optional[str] = None,
        required_item_types: Optional[Iterable[ItemType]] = None,
        idempotency_key: Optional[str] = None,
    ) -> List[InventoryLot]:
        """Record a whole delivery at once — one lot per item line.

        ``required_item_types``: every line's item is re-validated under lock
        (``_items_in_domain_locked``); one miss raises
        ``ItemOutsideDomainError`` and nothing is received.

        Pre-stocking is how dated stock reaches the crews: a lot added here is
        immediately offered in the check screen's swap picker, so a member
        pulling an expired or used unit has a replacement to select. Entering a
        shipment one item-detail page at a time was the friction that kept that
        stock from existing.

        All or nothing. A partially-applied delivery is worse than a rejected
        one: the officer has no way to tell which lines landed, and re-entering
        the shipment would double-count whatever did. A resend with the same
        ``idempotency_key`` answers with the lots already received.
        """
        if not entries:
            return []
        # Every refusal below raises, which ends the request and rolls the
        # claim back with it.
        claim, prior = await self._claim_stock_request(
            organization_id, StockRequestKind.DELIVERY, idempotency_key
        )
        if prior is not None:
            return await self._lots_by_ids(prior, organization_id)

        # XC-1: every inventory_item_id here is client-supplied. Resolve them
        # in one org-scoped query rather than trusting the ids — an unchecked
        # one would file a lot against another department's item.
        item_ids = {str(e["inventory_item_id"]) for e in entries}
        result = await self.db.execute(
            select(InventoryItem.id).where(
                InventoryItem.id.in_(item_ids),
                InventoryItem.organization_id == organization_id,
            )
        )
        known = {row for row in result.scalars().all()}
        missing = item_ids - known
        if missing:
            raise ValueError(
                f"{counted(len(missing), 'item in this delivery is', 'items in this delivery are')} not in your "
                "inventory and not received"
            )
        if required_item_types is not None and not await self._items_in_domain_locked(
            known, organization_id, required_item_types
        ):
            raise ItemOutsideDomainError()

        await self._carry_forward_column_stock(
            organization_id, sorted(known), created_by
        )

        lots: List[InventoryLot] = []
        for entry in entries:
            data = {k: v for k, v in entry.items() if k != "inventory_item_id"}
            lot = InventoryLot(
                id=generate_uuid(),
                organization_id=organization_id,
                inventory_item_id=str(entry["inventory_item_id"]),
                created_by=created_by,
                **data,
            )
            note_stock_change(lot, StockMovementReason.LOT_ADDED, actor_id=created_by)
            self.db.add(lot)
            lots.append(lot)
        await self._settle_stock_request(claim, [str(lot.id) for lot in lots])

        await self.db.commit()
        for lot in lots:
            await self.db.refresh(lot)
        return lots

    async def create_items_bulk(
        self,
        organization_id,
        entries: List[Dict[str, Any]],
        created_by,
    ) -> Tuple[List[InventoryItem], List[str]]:
        """Create many catalog items at once, skipping names already on file.

        Stocking a catalog is a list-shaped job — a department types up its
        consumables once, thirty lines at a time — and the one-item-per-modal
        form is what leaves that catalog half-built. A half-built catalog is
        what leaves checklist positions unlinked, which is what leaves
        expirations untracked.

        Returns ``(created, skipped_names)``. A name that already exists is
        skipped rather than rejected: re-pasting a list after adding two lines
        to it is the normal way this gets used, and failing the whole batch for
        the twenty-eight that already landed would punish exactly that.

        All or nothing on *errors*, though — a validation failure writes
        nothing, because a partially-applied paste gives the officer no way to
        tell where the list stopped.
        """
        if not entries:
            return [], []

        # Retired items are left out, as in _item_id_by_name: a name only a
        # retired item carries is not in the catalog anyone can search.
        existing = await self.db.execute(
            select(InventoryItem.name).where(
                InventoryItem.organization_id == organization_id,
                InventoryItem.active.is_(True),
            )
        )
        known_colors = await self._known_colors(organization_id)
        seen = {normalize_name(n) for n in existing.scalars().all() if n}

        items: List[InventoryItem] = []
        skipped: List[str] = []

        for entry in entries:
            data = dict(entry)
            name = (data.get("name") or "").strip()
            if not name:
                raise ValueError("Every item needs a name")

            key = normalize_name(name)
            # Guards against duplicates already on file *and* repeats within
            # this paste, which is where a copied spreadsheet column usually
            # goes wrong.
            if key in seen:
                skipped.append(name)
                continue
            seen.add(key)

            data["name"] = name
            # An explicit null would reach is_pool_without_stock as None < 1
            # (a TypeError) or the constructor as a NULL count. Leaving the
            # key out is how a row asks for the default count.
            if "quantity" in data and data["quantity"] is None:
                raise ValueError(f"{name}: quantity cannot be empty")

            if is_pool_without_stock(data):
                raise ValueError(
                    f"{name}: pool items must have a quantity of 1 or more"
                )

            # Every check a single new item gets, including that the ids on
            # each row belong to the caller's organization (INV-4, XC-1). Rows
            # accepted above are flushed before it reads, so a code repeated
            # within the paste is refused too.
            invalid = await self.validate_new_item(organization_id, data)
            if invalid:
                raise ValueError(f"{name}: {invalid}")

            if "purchase_price" in data and "current_value" not in data:
                data["current_value"] = data["purchase_price"]
            self._settle_style_fields(data)
            if data.get("color"):
                data["color"] = canonical_color(data["color"], known_colors)
                known_colors.append(data["color"])

            if not data.get("barcode"):
                data["barcode"] = await self._next_sequential_barcode(organization_id)

            item = InventoryItem(
                organization_id=organization_id, created_by=created_by, **data
            )
            note_stock_change(item, StockMovementReason.ITEM_ADDED, actor_id=created_by)
            self.db.add(item)
            items.append(item)

        await record_creation_sightings(
            self.db, items, str(created_by) if created_by else None
        )
        await self.db.commit()
        for item in items:
            await self.db.refresh(item)
        return items, skipped

    async def _item_id_by_name(self, organization_id: str, name: str) -> Optional[str]:
        """The id of the org's item carrying this name, if any.

        Deliberately spans the **whole** catalog, medical stock included. The
        gear list (`GET /inventory/items`) excludes medical types by design, so
        a caller that only searched there cannot answer this — and a caller that
        assumes it can is how one item becomes two rows with its checklist links
        and replacement lots split between them.

        Matched on `normalize_name` rather than raw equality, for the same
        reason `create_items_bulk` does: "Gauze Pads, 4x4" and "gauze pads 4x4"
        are the same box.
        """
        key = normalize_name(name)
        if not key:
            return None
        result = await self.db.execute(
            select(InventoryItem.id, InventoryItem.name).where(
                InventoryItem.organization_id == organization_id,
                # Active rows only. A retired item is hidden from every catalog
                # search (they all pass active_only), so handing one back would
                # report a link to a row the crew cannot find, in retired
                # condition — and where a name has both a retired and an active
                # row, an unordered query could return the wrong one of the two.
                InventoryItem.active.is_(True),
            )
        )
        return next(
            (iid for iid, n in result.all() if n and normalize_name(n) == key),
            None,
        )

    async def create_item_if_absent(
        self,
        organization_id: str,
        item_data: Dict[str, Any],
        created_by: str,
        item_types: Optional[Iterable[ItemType]] = None,
    ) -> Tuple[Optional[InventoryItem], bool, Optional[str]]:
        """Create a catalog row, or hand back the one already carrying the name.

        Returns ``(item, created, error)``.

        One operation rather than a check the caller makes and then acts on.
        A create-and-link screen that asks from the browser leaves seconds
        between the question and the write, and a second editor filing the same
        name inside that window gets a duplicate — one item as two rows, with
        its checklist links and replacement lots split between them and nothing
        in the UI afterwards saying so.

        Returning the existing row rather than an error is the point: the caller
        wanted a link, and an item it could not see (medical stock is absent
        from the gear list it searched) is still the right thing to link to.

        Applies to pool rows only — see the comment on the check below.

        This narrows the window to a single transaction; it does not close it.
        ``inventory_items`` carries no unique constraint on (organization,
        name) — `create_items_bulk` has the same property — so two creates
        landing in the same instant can still both find nothing. Closing that
        needs the constraint and a backfill for the duplicate names already on
        file, which is a schema change rather than a caller fix.

        ``item_types`` scopes the caller to one domain (the medical supplies
        route passes ``MEDICAL_ITEM_TYPES``). The name is still looked up
        across the whole catalog — that is what stops the duplicate — but a
        match filed outside the domain raises
        ``ItemNameTakenOutsideDomainError`` instead of being handed back.
        """
        name = (item_data.get("name") or "").strip()
        if not name:
            return None, False, "Every item needs a name"

        # Only a pool row is one-per-name. A pool row is a *definition* — "the
        # department stocks 4x4 gauze" — and a second one splits the same
        # supply's lots and checklist links across two records. An individual
        # row is a *physical asset*, told apart by serial number or asset tag,
        # and a department owning two thermal imagers has two rows that share a
        # product name. Deduping those would alias two apparatus positions onto
        # one device, and quietly report the second truck as carrying the first
        # truck's imager.
        if item_data.get("tracking_type") == "pool":
            existing_id = await self._item_id_by_name(organization_id, name)
            if existing_id:
                if item_types is not None and not await self.item_in_domain(
                    existing_id, organization_id, item_types
                ):
                    raise ItemNameTakenOutsideDomainError(name)
                return (
                    await self.get_item_by_id(existing_id, organization_id),
                    False,
                    None,
                )

        item, error = await self.create_item(organization_id, item_data, created_by)
        return item, item is not None, error

    async def update_lot(
        self,
        lot_id: str,
        organization_id: str,
        data: Dict[str, Any],
        required_item_types: Optional[Iterable[ItemType]] = None,
        updated_by: Optional[str] = None,
        at_station: bool = False,
    ) -> Optional[InventoryLot]:
        """Update a stock lot.

        A quantity is written only over the one the editor loaded, sent as
        ``expected_quantity``: units a crew drew while the form was open would
        otherwise come back as stock that does not exist. A stale edit saves
        nothing and raises ``LotQuantityChangedError`` (INV2-11).
        ``updated_by`` is named in the stock ledger when the count changes.

        Raises ``ValueError`` if `data` sends an explicit null against a
        NOT NULL column (`quantity`) — callers already catch `ValueError`
        from the sibling `add_lots_bulk` on this same router and convert it
        to a 400.

        ``required_item_types``: the lot's item is re-validated under lock
        (``_items_in_domain_locked``); a miss returns ``None``.

        ``at_station``: raises ``PermissionError`` for a later expiry date.
        """
        lot = await self._get_lot(lot_id, organization_id)
        if not lot:
            return None
        if required_item_types is not None and not await self._items_in_domain_locked(
            [lot.inventory_item_id], organization_id, required_item_types
        ):
            return None
        expected = data.pop("expected_quantity", None)
        # Re-read under its lock: the ledger records this count as the one
        # being corrected, so it must be the committed one and not a copy an
        # issue has since drawn down.
        lot = await self.get_lot_locked(lot_id, organization_id)
        if not lot:
            return None
        if at_station and "expiration_date" in data:
            refuse_later_expiry(lot.expiration_date, data["expiration_date"])
        # An explicit null is left for apply_updates to refuse by name.
        if data.get("quantity") is not None:
            if lot.quantity != expected:
                current = lot.quantity
                await self.db.rollback()
                raise LotQuantityChangedError(current)
            note_stock_change(lot, StockMovementReason.CORRECTED, actor_id=updated_by)
        apply_updates(lot, data, skip={"id", "organization_id", "inventory_item_id"})
        await self.db.commit()
        await self.db.refresh(lot)
        return lot

    async def delete_lot(
        self,
        lot_id: str,
        organization_id: str,
        required_item_types: Optional[Iterable[ItemType]] = None,
        deleted_by: Optional[str] = None,
    ) -> bool:
        """Delete a stock lot.

        ``deleted_by`` is named in the stock ledger if the item's own count is
        cleared with its last lot.

        ``required_item_types``: the lot's item is re-validated under lock
        (``_items_in_domain_locked``); a miss returns ``False``.

        Raises ``LotHoldsUnitsError`` for a lot that still holds units, and
        ``LotReceivedAgainstReorderError`` for one a reorder receipt points at.
        """
        lot = await self._get_lot(lot_id, organization_id)
        if not lot:
            return False
        if required_item_types is not None and not await self._items_in_domain_locked(
            [lot.inventory_item_id], organization_id, required_item_types
        ):
            return False
        # The item is locked before its lot, and both are re-read, so the ledger
        # records what the lot really held.
        item = await self._get_item_locked(lot.inventory_item_id, organization_id)
        lot = await self._get_lot(lot_id, organization_id, for_update=True)
        if not lot:
            return False
        receipt = (
            await self.db.execute(
                select(ReorderRequest.item_name, ReorderRequest.purchase_order_number)
                .join(
                    ReorderReceipt,
                    ReorderReceipt.reorder_request_id == ReorderRequest.id,
                )
                .where(ReorderReceipt.inventory_lot_id == lot.id)
                .limit(1)
            )
        ).first()
        if receipt is not None:
            item_name, po_number = receipt
            label = f'"{item_name}"'
            if po_number:
                label += f" (PO {po_number})"
            raise LotReceivedAgainstReorderError(label)
        if lot.quantity:
            raise LotHoldsUnitsError(lot.quantity)
        await self.db.delete(lot)
        await self.db.flush()
        # Without its last lot the item is counted from its own quantity again,
        # and whatever that column last held would reappear as stock.
        if item and not await self._item_is_lot_stocked(
            str(item.id), str(organization_id)
        ):
            if item.quantity:
                note_stock_change(
                    item,
                    StockMovementReason.LOT_DELETED,
                    actor_id=deleted_by,
                    detail="Count from before the item had lots, cleared",
                )
            item.quantity = 0
        await self.db.commit()
        return True

    async def deactivate_storage_area(
        self, area_id: str, organization_id: str
    ) -> Optional[StorageArea]:
        """Deactivate (soft-delete) a storage area, or None if not in the org.

        Raises ``StorageAreaNotEmptyError`` while active items are stored in it
        or active areas are nested under it, the two counts the storage areas
        page shows. A lost or stolen item recorded there blocks it too, and is
        named separately because the page does not list it: when it is found it
        comes back with this area on it.
        """
        area = (
            await self.db.execute(
                select(StorageArea)
                .where(StorageArea.id == area_id)
                .where(StorageArea.organization_id == organization_id)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if not area:
            return None

        item_count = (
            await self.db.scalar(
                select(func.count(InventoryItem.id))
                .where(InventoryItem.organization_id == organization_id)
                .where(InventoryItem.storage_area_id == area.id)
                .where(InventoryItem.active.is_(True))
            )
            or 0
        )
        missing_count = (
            await self.db.scalar(
                select(func.count(InventoryItem.id))
                .where(InventoryItem.organization_id == organization_id)
                .where(InventoryItem.storage_area_id == area.id)
                .where(InventoryItem.active.is_(False))
                .where(InventoryItem.is_findable)
            )
            or 0
        )
        child_count = (
            await self.db.scalar(
                select(func.count(StorageArea.id))
                .where(StorageArea.organization_id == organization_id)
                .where(StorageArea.parent_id == area.id)
                .where(StorageArea.is_active.is_(True))
            )
            or 0
        )
        if item_count or child_count or missing_count:
            raise StorageAreaNotEmptyError(item_count, child_count, missing_count)

        area.is_active = False
        await self.db.commit()
        return area

    async def get_lots_for_items(
        self, organization_id: str, item_ids: List[str]
    ) -> Dict[str, List[InventoryLot]]:
        """Map each item id to its in-stock lots (quantity > 0).

        Read as the replacement stock behind a checklist position, so a
        medical supply kept on the apparatus only has none
        (``_shelf_lots_count``): lots left on it from before it was marked
        would otherwise tell the weekly email a swap is ready.
        """
        if not item_ids:
            return {}
        result = await self.db.execute(
            select(InventoryLot)
            .join(InventoryItem, InventoryItem.id == InventoryLot.inventory_item_id)
            .where(
                InventoryLot.organization_id == organization_id,
                InventoryLot.inventory_item_id.in_(item_ids),
                InventoryLot.quantity > 0,
                self._shelf_lots_count(organization_id),
                # A recalled lot is not replacement stock: it would be
                # offered as a swap the swap then refuses.
                self._lot_not_recalled(organization_id),
            )
            .order_by(
                InventoryLot.expiration_date.is_(None),
                InventoryLot.expiration_date.asc(),
            )
        )
        by_item: Dict[str, List[InventoryLot]] = {}
        for lot in result.scalars().all():
            by_item.setdefault(lot.inventory_item_id, []).append(lot)
        return by_item

    async def find_lots_by_number(
        self,
        organization_id: str,
        lot_number: str,
        item_types: Optional[Iterable[ItemType]] = None,
    ) -> List[Tuple[InventoryLot, str]]:
        """Stock-room lots whose number contains ``lot_number``, with the item
        name: the shelf half of the recall lookup.

        Case-insensitive and a substring, because a recall notice and a label
        rarely agree on case or on a leading prefix. Lots still holding stock,
        of active items, dated or not; a medical supply kept on the apparatus
        only contributes none (``_shelf_lots_count``), as everywhere else.
        """
        needle = lot_number.strip()
        if not needle:
            return []
        query = (
            select(InventoryLot, InventoryItem.name)
            .join(InventoryItem, InventoryItem.id == InventoryLot.inventory_item_id)
            .where(
                InventoryLot.organization_id == organization_id,
                InventoryItem.active.is_(True),
                InventoryLot.quantity > 0,
                InventoryLot.lot_number.ilike(
                    like_pattern(needle), escape=LIKE_ESCAPE_CHAR
                ),
                self._shelf_lots_count(organization_id),
            )
        )
        if item_types:
            query = query.where(
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(organization_id, set(item_types))
                )
            )
        result = await self.db.execute(
            query.order_by(
                InventoryLot.expiration_date.is_(None),
                InventoryLot.expiration_date.asc(),
                InventoryItem.name.asc(),
            )
        )
        return [(row[0], row[1]) for row in result.all()]

    async def get_expiring_lots(
        self,
        organization_id: str,
        days_ahead: int = 30,
        item_types: Optional[Iterable[ItemType]] = None,
        today: Optional[date] = None,
        include_recalled: bool = True,
    ) -> List[Tuple[InventoryLot, str]]:
        """Get in-stock lots expiring within N days, with the item name.

        ``item_types`` narrows the result to one domain so the medical-supply
        page reports its own expiring stock and not the whole department's.
        ``today`` is the department's date, resolved from the org if omitted.

        A retired item's lots are left out, as the dashboard's expiring count
        already leaves them: the item is off every list, so the lots could
        be neither acted on from here nor told apart from live stock. So are
        the lots of a medical supply kept on the apparatus only
        (``_shelf_lots_count``).

        ``include_recalled=False`` leaves out lots under an active recall, for
        a caller that reports those on their own (INV2-15).
        """
        if today is None:
            today = await resolve_org_today(self.db, organization_id)
        cutoff = today + timedelta(days=days_ahead)
        query = (
            select(InventoryLot, InventoryItem.name)
            .join(InventoryItem, InventoryItem.id == InventoryLot.inventory_item_id)
            .where(
                InventoryLot.organization_id == organization_id,
                InventoryItem.active.is_(True),
                InventoryLot.quantity > 0,
                InventoryLot.expiration_date.isnot(None),
                InventoryLot.expiration_date <= cutoff,
                self._shelf_lots_count(organization_id),
            )
        )
        if item_types:
            query = query.where(
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(organization_id, set(item_types))
                )
            )
        if not include_recalled:
            query = query.where(self._lot_not_recalled(organization_id))
        result = await self.db.execute(
            query.order_by(InventoryLot.expiration_date.asc())
        )
        return [(row[0], row[1]) for row in result.all()]

    async def item_sizes(
        self, organization_id: str, item_ids: Iterable[str]
    ) -> Dict[str, Optional[str]]:
        """``{item_id: size}`` for these items, org-scoped, in one query."""
        ids = {str(i) for i in item_ids}
        if not ids:
            return {}
        result = await self.db.execute(
            select(InventoryItem.id, InventoryItem.size).where(
                InventoryItem.id.in_(ids),
                InventoryItem.organization_id == str(organization_id),
            )
        )
        return {str(item_id): size for item_id, size in result.all()}

    async def item_category_names(
        self, organization_id: str, item_ids: Iterable[str]
    ) -> Dict[str, Optional[str]]:
        """``{item_id: category name}`` for these items, org-scoped, in one query.

        An uncategorized item maps to None.
        """
        ids = {str(i) for i in item_ids}
        if not ids:
            return {}
        result = await self.db.execute(
            select(InventoryItem.id, InventoryCategory.name)
            .outerjoin(
                InventoryCategory,
                and_(
                    InventoryCategory.id == InventoryItem.category_id,
                    InventoryCategory.organization_id == str(organization_id),
                ),
            )
            .where(
                InventoryItem.id.in_(ids),
                InventoryItem.organization_id == str(organization_id),
            )
        )
        return {str(item_id): name for item_id, name in result.all()}

    async def storage_area_index(
        self, organization_id: str
    ) -> Dict[str, Dict[str, Any]]:
        """Every storage area in the organization, with its room and path.

        A storage area names its room only at the top of its tree — a shelf
        inherits the room of the rack it sits in (see ``StorageArea``) — so
        both the room and the readable path ("Cabinet B › Shelf 2") are
        resolved here by walking parents, once, rather than per row. Inactive
        areas are included so an item still filed in one keeps its label; the
        caller decides whether to offer them.
        """
        org = str(organization_id)
        rows = (
            await self.db.execute(
                select(
                    StorageArea.id,
                    StorageArea.name,
                    StorageArea.label,
                    StorageArea.storage_type,
                    StorageArea.parent_id,
                    StorageArea.location_id,
                    StorageArea.is_active,
                    StorageArea.sort_order,
                ).where(StorageArea.organization_id == org)
            )
        ).all()
        rooms = await self.location_names(org)
        raw = {str(r.id): r for r in rows}

        index: Dict[str, Dict[str, Any]] = {}

        def resolve(area_id: str) -> Dict[str, Any]:
            if area_id in index:
                return index[area_id]
            # Walk to the top, guarding against a parent cycle a bad edit
            # could leave behind: a repeated id ends the walk.
            chain: List[Any] = []
            seen: set = set()
            current: Optional[str] = area_id
            while current and current in raw and current not in seen:
                seen.add(current)
                chain.append(raw[current])
                current = (
                    str(raw[current].parent_id) if raw[current].parent_id else None
                )
            chain.reverse()
            location_id = next(
                (str(a.location_id) for a in chain if a.location_id), None
            )
            row = raw[area_id]
            entry = {
                "id": area_id,
                "name": row.name,
                "label": row.label,
                "storage_type": getattr(row.storage_type, "value", row.storage_type),
                "parent_id": str(row.parent_id) if row.parent_id else None,
                "location_id": location_id,
                "location_name": rooms.get(location_id) if location_id else None,
                "is_active": bool(row.is_active),
                "sort_order": row.sort_order or 0,
                "path": [a.name for a in chain],
            }
            index[area_id] = entry
            return entry

        for area_id in raw:
            resolve(area_id)
        return index

    async def location_names(self, organization_id: str) -> Dict[str, str]:
        """``{location_id: name}`` for the organization's rooms and places."""
        rows = await self.db.execute(
            select(Location.id, Location.name).where(
                Location.organization_id == str(organization_id)
            )
        )
        return {str(loc_id): name for loc_id, name in rows.all()}

    @staticmethod
    def storage_path(
        item: Any,
        areas: Dict[str, Dict[str, Any]],
        rooms: Dict[str, str],
    ) -> Optional[str]:
        """ "Station 1 › Supply Room › Shelf 2" for an item, or None.

        The room is the shelf's own, so the path never puts a shelf in a room
        it is not in. The item's room is used when it is on no shelf, or on
        one with no room.
        """
        area = areas.get(str(item.storage_area_id)) if item.storage_area_id else None
        room_id = None
        seen: Set[str] = set()
        above = area
        # A shelf with no room of its own is in the room of what holds it.
        while above is not None and room_id is None and above["id"] not in seen:
            seen.add(above["id"])
            room_id = above["location_id"]
            above = areas.get(str(above["parent_id"])) if above["parent_id"] else None
        if room_id is None and item.location_id:
            room_id = str(item.location_id)
        parts: List[str] = []
        if room_id and rooms.get(room_id):
            parts.append(rooms[room_id])
        if area is not None:
            parts.extend(area["path"])
        return " › ".join(parts) or None

    async def storage_paths_for(
        self, organization_id: str, item_ids: Iterable[str]
    ) -> Dict[str, Optional[str]]:
        """``{item_id: "Room › Cabinet › Shelf"}`` for these items, org-scoped."""
        ids = [str(i) for i in item_ids]
        if not ids:
            return {}
        items = (
            (
                await self.db.execute(
                    select(InventoryItem).where(
                        InventoryItem.id.in_(ids),
                        InventoryItem.organization_id == str(organization_id),
                    )
                )
            )
            .scalars()
            .all()
        )
        areas = await self.storage_area_index(str(organization_id))
        rooms = await self.location_names(str(organization_id))
        return {str(i.id): self.storage_path(i, areas, rooms) for i in items}

    @staticmethod
    def area_and_descendants(
        areas: Dict[str, Dict[str, Any]], area_id: str
    ) -> List[str]:
        """This area and every area nested under it, at any depth."""
        children: Dict[str, List[str]] = {}
        for a in areas.values():
            if a["parent_id"]:
                children.setdefault(a["parent_id"], []).append(a["id"])
        found: List[str] = []
        stack = [str(area_id)]
        while stack:
            current = stack.pop()
            if current in found:
                continue
            found.append(current)
            stack.extend(children.get(current, []))
        return found

    async def item_ids_stored_in(
        self,
        organization_id: str,
        item_types: Iterable[ItemType],
        *,
        location_id: Optional[str] = None,
        storage_area_id: Optional[str] = None,
    ) -> List[str]:
        """Items filed in a room or a storage area, nested areas included.

        A room matches an item filed under it directly, or on any area inside
        it — the area forms do not always set the room as well. An area
        matches itself and everything nested beneath it, so asking for
        "Cabinet B" finds the gauze on Shelf 2 of it.
        """
        org = str(organization_id)
        areas = await self.storage_area_index(org)
        area_ids: List[str] = []
        if storage_area_id:
            if str(storage_area_id) not in areas:
                return []
            area_ids = self.area_and_descendants(areas, str(storage_area_id))
        elif location_id:
            area_ids = [
                a["id"] for a in areas.values() if a["location_id"] == str(location_id)
            ]
        conditions: List[Any] = []
        if area_ids:
            conditions.append(InventoryItem.storage_area_id.in_(area_ids))
        if location_id and not storage_area_id:
            conditions.append(InventoryItem.location_id == str(location_id))
        if not conditions:
            return []
        rows = await self.db.execute(
            select(InventoryItem.id)
            .join(InventoryCategory, InventoryCategory.id == InventoryItem.category_id)
            .where(
                InventoryItem.organization_id == org,
                InventoryCategory.item_type.in_(list(item_types)),
                or_(*conditions),
            )
        )
        return [str(i) for i in rows.scalars().all()]

    async def item_ids_kept_in_stock(
        self, organization_id: str, item_types: Iterable[ItemType]
    ) -> List[str]:
        """Items that have a stock room behind them (not ``apparatus_only``).

        The population a delivery can be received into: a supply kept on the
        apparatus only has no shelf for a delivery to land on.
        """
        rows = await self.db.execute(
            select(InventoryItem.id)
            .join(InventoryCategory, InventoryCategory.id == InventoryItem.category_id)
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryCategory.item_type.in_(list(item_types)),
                InventoryItem.apparatus_only.is_(False),
            )
        )
        return [str(i) for i in rows.scalars().all()]

    async def next_lot_expirations(
        self, organization_id: str, item_ids: Iterable[str]
    ) -> Dict[str, date]:
        """``{item_id: soonest expiry}`` across lots that still hold stock.

        Expired lots count: a lot past its date with units left in it is the
        most urgent thing on the shelf, and leaving it out would show the next
        good date over stock that has to be pulled. Empty lots and lots with
        no date have nothing to report, and nor do the lots of a medical
        supply kept on the apparatus only (``_shelf_lots_count``).
        """
        ids = {str(i) for i in item_ids}
        if not ids:
            return {}
        result = await self.db.execute(
            select(
                InventoryLot.inventory_item_id, func.min(InventoryLot.expiration_date)
            )
            .join(InventoryItem, InventoryItem.id == InventoryLot.inventory_item_id)
            .where(
                InventoryLot.organization_id == str(organization_id),
                InventoryLot.inventory_item_id.in_(ids),
                InventoryLot.quantity > 0,
                InventoryLot.expiration_date.is_not(None),
                self._shelf_lots_count(organization_id),
            )
            .group_by(InventoryLot.inventory_item_id)
        )
        # The WHERE excludes undated lots, so MIN is never NULL for a row
        # returned; the guard is for the type checker's benefit only.
        return {
            str(item_id): soonest
            for item_id, soonest in result.all()
            if soonest is not None
        }

    async def category_item_counts(
        self, organization_id: str, category_ids: Iterable[str]
    ) -> Dict[str, int]:
        """Active items filed under each category, org-scoped, in one query.

        Active only, matching the supply list a category card opens, so the
        count on the card and the rows under it agree.
        """
        ids = {str(i) for i in category_ids}
        if not ids:
            return {}
        result = await self.db.execute(
            select(InventoryItem.category_id, func.count(InventoryItem.id))
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.category_id.in_(ids),
                InventoryItem.active.is_(True),
            )
            .group_by(InventoryItem.category_id)
        )
        return {str(cat_id): int(n) for cat_id, n in result.all()}

    async def pool_item_ids_by_name(
        self,
        organization_id: str,
        item_types: Iterable[ItemType],
    ) -> Dict[str, str]:
        """Active pool items in a domain, keyed by ``normalize_name``.

        One query for a whole import, rather than ``_item_id_by_name`` per row
        — that scans the org's entire catalog each call, and an import naming
        two hundred lots would scan it two hundred times.

        Pool rows only, for the reason ``create_item_if_absent`` gives: a pool
        row is the definition of a supply and owns its lots, while two
        individual rows sharing a name are two physical devices. Oldest first
        wins a name collision, so an older record's lots are not split onto a
        later duplicate.
        """
        result = await self.db.execute(
            select(InventoryItem.id, InventoryItem.name)
            .where(
                InventoryItem.organization_id == organization_id,
                InventoryItem.active.is_(True),
                InventoryItem.tracking_type == TrackingType.POOL,
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(organization_id, set(item_types))
                ),
            )
            .order_by(InventoryItem.created_at.asc(), InventoryItem.id.asc())
        )
        by_name: Dict[str, str] = {}
        for item_id, name in result.all():
            key = normalize_name(name or "")
            if key:
                by_name.setdefault(key, str(item_id))
        return by_name

    async def get_lots_for_export(
        self,
        organization_id: str,
        item_types: Iterable[ItemType],
    ) -> List[Tuple[InventoryLot, str, Optional[str]]]:
        """Every stocked lot in a domain, as ``(lot, item_name, category_name)``.

        The lot-level counterpart to the items export: one row per lot still
        holding stock, soonest expiry first, so an expiry audit reads top-down.
        Undated lots sort last rather than first — MySQL orders NULL ahead of
        any date ascending, which would bury the lots that actually expire.

        Retired items and emptied lots are left out for the reason
        ``get_expiring_lots`` gives: neither is stock anyone can act on.
        """
        query = (
            select(InventoryLot, InventoryItem.name, InventoryCategory.name)
            .join(InventoryItem, InventoryItem.id == InventoryLot.inventory_item_id)
            .outerjoin(
                InventoryCategory, InventoryCategory.id == InventoryItem.category_id
            )
            .where(
                InventoryLot.organization_id == organization_id,
                InventoryItem.organization_id == organization_id,
                InventoryItem.active.is_(True),
                InventoryLot.quantity > 0,
                self._shelf_lots_count(organization_id),
                InventoryItem.category_id.in_(
                    self._category_ids_of_type(organization_id, set(item_types))
                ),
            )
            .order_by(
                InventoryLot.expiration_date.is_(None),
                InventoryLot.expiration_date.asc(),
                InventoryItem.name.asc(),
                InventoryLot.id.asc(),
            )
        )
        result = await self.db.execute(query)
        return [(row[0], row[1], row[2]) for row in result.all()]

    async def get_overdue_checkouts_for_alerts(
        self,
        organization_id: UUID | str,
    ) -> List[CheckOutRecord]:
        """Get overdue checkouts for email alerts."""
        now = datetime.now(timezone.utc)
        result = await self.db.execute(
            select(CheckOutRecord)
            .where(CheckOutRecord.organization_id == str(organization_id))
            .where(CheckOutRecord.is_returned.is_(False))
            .where(CheckOutRecord.expected_return_at.isnot(None))
            .where(CheckOutRecord.expected_return_at < now)
            .options(
                selectinload(CheckOutRecord.item),
                selectinload(CheckOutRecord.user),
            )
            .order_by(CheckOutRecord.expected_return_at.asc())
        )
        return list(result.scalars().all())

    # ------------------------------------------------------------------
    # NFPA Retirement Due Alerts
    # ------------------------------------------------------------------

    async def get_nfpa_retirement_due_items(
        self,
        organization_id: UUID | str,
        days_ahead: int = 180,
        today: Optional[date] = None,
    ) -> List[Dict[str, Any]]:
        """Get PPE items approaching NFPA 10-year retirement date.

        ``today`` is the department's date, resolved from the org if omitted:
        the days-until count decides the Past Due bucket in the alert email.
        """
        from app.models.inventory import NFPAItemCompliance

        if today is None:
            today = await resolve_org_today(self.db, organization_id)
        cutoff = today + timedelta(days=days_ahead)

        result = await self.db.execute(
            select(NFPAItemCompliance, InventoryItem)
            .join(InventoryItem, InventoryItem.id == NFPAItemCompliance.item_id)
            .where(NFPAItemCompliance.organization_id == str(organization_id))
            .where(InventoryItem.organization_id == str(organization_id))
            .where(InventoryItem.active.is_(True))
            .where(NFPAItemCompliance.expected_retirement_date.isnot(None))
            .where(NFPAItemCompliance.expected_retirement_date <= cutoff)
            .where(NFPAItemCompliance.is_retired_by_age.is_(False))
            .order_by(
                NFPAItemCompliance.expected_retirement_date.asc(),
                InventoryItem.name.asc(),
            )
        )

        items_due = []
        for rec, item in result.all():
            retirement_date = rec.expected_retirement_date
            if retirement_date is None:
                continue
            items_due.append(
                {
                    "item_id": item.id,
                    "item_name": item.name,
                    "serial_number": item.serial_number,
                    "asset_tag": item.asset_tag,
                    "retirement_date": retirement_date.isoformat(),
                    "days_until_retirement": (retirement_date - today).days,
                    "assigned_to": item.assigned_to_user_id,
                }
            )

        return items_due

    # ------------------------------------------------------------------
    # Reorder Requests
    # ------------------------------------------------------------------

    async def list_reorder_requests(
        self,
        organization_id: UUID | str,
        status: Optional[str] = None,
        urgency: Optional[str] = None,
        search: Optional[str] = None,
    ) -> List[ReorderRequest]:
        """List reorder requests for an organization with optional filters."""
        q = (
            select(ReorderRequest)
            .where(ReorderRequest.organization_id == str(organization_id))
            .order_by(ReorderRequest.created_at.desc())
        )
        if status:
            q = q.where(ReorderRequest.status == status)
        if urgency:
            q = q.where(ReorderRequest.urgency == urgency)
        if search:
            # INV-5: escape LIKE wildcards, matching the other search methods —
            # otherwise a literal % or _ in the box is treated as a wildcard.
            q = q.where(
                or_(
                    *[
                        column.ilike(like_pattern(search), escape=LIKE_ESCAPE_CHAR)
                        for column in (
                            ReorderRequest.item_name,
                            ReorderRequest.vendor,
                            ReorderRequest.purchase_order_number,
                        )
                    ],
                    ReorderRequest.vendor_id.in_(
                        select(InventoryVendor.id).where(
                            InventoryVendor.organization_id == str(organization_id),
                            InventoryVendor.name.ilike(
                                like_pattern(search), escape=LIKE_ESCAPE_CHAR
                            ),
                        )
                    ),
                )
            )
        q = q.options(
            selectinload(ReorderRequest.requester),
            selectinload(ReorderRequest.approver),
            selectinload(ReorderRequest.vendor_record),
        )
        result = await self.db.execute(q)
        return list(result.scalars().all())

    async def get_reorder_request(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        refresh_loaded: bool = False,
    ) -> Optional[ReorderRequest]:
        """Get a single reorder request.

        ``refresh_loaded`` re-reads relationships the session already holds.
        A second query returns the same identity-mapped instance and leaves
        loaded relationships alone, so after an update changes ``vendor_id``
        the row would otherwise be serialized with the *previous* vendor's
        name still attached.
        """
        query = (
            select(ReorderRequest)
            .where(ReorderRequest.id == str(request_id))
            .where(ReorderRequest.organization_id == str(organization_id))
            .options(
                selectinload(ReorderRequest.requester),
                selectinload(ReorderRequest.approver),
                selectinload(ReorderRequest.vendor_record),
            )
        )
        if refresh_loaded:
            query = query.execution_options(populate_existing=True)
        result = await self.db.execute(query)
        reorder_request: Optional[ReorderRequest] = result.scalars().first()
        return reorder_request

    async def _assert_reorder_fks_in_org(
        self, data: Dict[str, Any], organization_id: UUID | str
    ) -> None:
        # INV-4 (XC-1): a reorder can name a specific item and/or category; each
        # is optional and must belong to the caller's org. Only keys present are
        # checked, so a partial update leaves the others untouched.
        if "item_id" in data:
            await assert_in_org(
                self.db,
                InventoryItem,
                data.get("item_id"),
                organization_id,
                allow_none=True,
                label="item",
            )
        if "category_id" in data:
            await assert_in_org(
                self.db,
                InventoryCategory,
                data.get("category_id"),
                organization_id,
                allow_none=True,
                label="category",
            )
        if "vendor_id" in data:
            await assert_in_org(
                self.db,
                InventoryVendor,
                data.get("vendor_id"),
                organization_id,
                allow_none=True,
                label="vendor",
            )

    async def create_reorder_request(
        self,
        organization_id: UUID | str,
        data: Dict[str, Any],
        requested_by: str,
    ) -> Tuple[Optional[ReorderRequest], Optional[str]]:
        """Create a new reorder request."""
        try:
            await self._assert_reorder_fks_in_org(data, organization_id)
            reorder = ReorderRequest(
                organization_id=str(organization_id),
                requested_by=requested_by,
                **data,
            )
            self.db.add(reorder)
            await self.db.flush()
            await self.db.refresh(reorder)
            return reorder, None
        except Exception as e:
            logger.error(f"Error creating reorder request: {e}")
            return None, str(e)

    async def update_reorder_request(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        data: Dict[str, Any],
        current_user_id: str,
    ) -> Tuple[Optional[ReorderRequest], Optional[str]]:
        """Update a reorder request's editable details under a row lock."""
        try:
            # INV-16: lock the row so this edit serializes against a concurrent
            # receipt or transition, and read it with populate_existing so the
            # quantity_received compared below is the committed value, not one
            # the identity map held from before the lock was taken.
            reorder = await self.db.scalar(
                select(ReorderRequest)
                .where(
                    ReorderRequest.id == str(request_id),
                    ReorderRequest.organization_id == str(organization_id),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            if not reorder:
                return None, "Reorder request not found"

            # Before anything reads the payload: a null status would pass the
            # workflow check below as falsy, and a null quantity would reach
            # the floor comparison as None (INV2-4).
            reject_null_for_required(reorder, data)

            if "quantity_received" in data:
                return None, "Received quantity changes require the receiving workflow"

            # W41-5: the item link may be set or corrected until stock arrives
            # against it; after that, moving it would leave the received units
            # posted to one item and the order naming another.
            if (
                "item_id" in data
                and (reorder.quantity_received or 0) > 0
                and str(data.get("item_id") or "") != str(reorder.item_id or "")
            ):
                return None, (
                    "The linked item cannot change once stock has been received "
                    "against it"
                )

            # receive_reorder's outstanding check assumes requested >= received;
            # an edit lowering the order below what has already arrived would
            # leave a negative outstanding quantity.
            new_requested = data.get("quantity_requested")
            received = reorder.quantity_received or 0
            if new_requested is not None and new_requested < received:
                return None, (
                    f"Quantity requested cannot be lower than the {received} "
                    "already received"
                )

            await self._assert_reorder_fks_in_org(data, organization_id)

            new_status = data.get("status")
            if new_status and new_status != reorder.status.value:
                return None, "Status changes require a workflow action"

            changed = {
                key: value
                for key, value in data.items()
                if key != "status" and getattr(reorder, key) != value
            }
            for key, value in data.items():
                setattr(reorder, key, value)

            policy_error = await self._ordered_without_policy_fields(
                reorder, changed, organization_id
            )
            if policy_error:
                await self.db.rollback()
                return None, policy_error
            # An approval names the version it was given, so an officer who
            # was looking at the old figures has to look again. Linking the item
            # changes no figure, and the receipt dialog links and then receives
            # against the version it opened with.
            if changed.keys() - {"item_id"}:
                reorder.version += 1

            await self.db.flush()
            # Re-fetch rather than refresh: refresh expires the relationships
            # the response needs (requester, approver, vendor), and reloading
            # them lazily is not an option under asyncio. populate_existing so a
            # changed vendor_id does not come back beside the old vendor's name.
            reorder = await self.get_reorder_request(
                request_id, organization_id, refresh_loaded=True
            )
            return reorder, None
        except Exception as e:
            logger.error(f"Error updating reorder request: {e}")
            return None, str(e)

    async def _ordered_without_policy_fields(
        self,
        reorder: ReorderRequest,
        changed: Dict[str, Any],
        organization_id: UUID | str,
    ) -> Optional[str]:
        """Why an edit may not clear what the department needs to place an order.

        Placing the order checks both; clearing one afterwards would leave an
        order on file that the policy says could not have been placed.
        """
        if reorder.status not in (
            ReorderStatus.ORDERED,
            ReorderStatus.PARTIALLY_RECEIVED,
        ):
            return None
        org = await self.db.get(Organization, str(organization_id))
        if org is None:
            return "Organization not found"
        if (
            org.reorder_vendor_required
            and changed.keys() & {"vendor", "vendor_id"}
            and not (reorder.vendor_id or (reorder.vendor or "").strip())
        ):
            return "Department policy requires a vendor on an ordered request"
        if (
            org.reorder_po_required
            and "purchase_order_number" in changed
            and not (reorder.purchase_order_number or "").strip()
        ):
            return (
                "Department policy requires a purchase-order reference on an "
                "ordered request"
            )
        return None

    async def transition_reorder_request(
        self, request_id, organization_id, data, current_user_id
    ):
        """Apply only an allowed forward/cancellation edge under a row lock."""
        row = await self.db.scalar(
            select(ReorderRequest)
            .where(
                ReorderRequest.id == str(request_id),
                ReorderRequest.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        if not row:
            return None, "Reorder request not found"
        if row.version != data["expected_version"]:
            return None, "Reorder request was updated by another user; reload and retry"
        current = row.status.value
        action = data["action"]
        edges = {
            ("pending", "approve"): "approved",
            ("approved", "mark_ordered"): "ordered",
            # The supplier will not send the rest. quantity_requested stays as
            # ordered, so the record still shows the delivery came up short.
            ("partially_received", "close_short"): "received",
        }
        target = edges.get((current, action))
        if action == "cancel" and current in {"pending", "approved", "ordered"}:
            target = "cancelled"
        if not target:
            return None, (
                f"This request is {current.replace('_', ' ')}, so it cannot be "
                f"{_REORDER_ACTION_WORDS.get(action, 'changed')}"
            )
        now = datetime.now(timezone.utc)
        if target == "approved":
            row.approved_by, row.approved_at = current_user_id, now
        if target == "ordered":
            if "vendor_id" in data:
                await self._assert_reorder_fks_in_org(
                    {"vendor_id": data.get("vendor_id")}, organization_id
                )
                row.vendor_id = (
                    str(data["vendor_id"]) if data.get("vendor_id") else None
                )
            if data.get("vendor"):
                row.vendor = data["vendor"].strip()
            if "purchase_order_number" in data:
                row.purchase_order_number = (
                    data["purchase_order_number"] or ""
                ).strip() or None
            org = await self.db.get(Organization, str(organization_id))
            if org is None:
                return None, "Organization not found"
            if org.reorder_vendor_required and not (
                row.vendor_id or (row.vendor and row.vendor.strip())
            ):
                return None, "Department policy requires a vendor before ordering"
            if org.reorder_po_required and not (
                row.purchase_order_number and row.purchase_order_number.strip()
            ):
                return (
                    None,
                    "Department policy requires a purchase-order reference before ordering",
                )
            row.ordered_at = now
        if target == "received":
            row.received_at = now
        row.status = ReorderStatus(target)
        row.version += 1
        await self.db.flush()
        return row, None

    async def correct_reorder_status(self, request_id, organization_id, data):
        row = await self.db.scalar(
            select(ReorderRequest)
            .where(
                ReorderRequest.id == str(request_id),
                ReorderRequest.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        if not row:
            return None, "Reorder request not found"
        if row.version != data["expected_version"]:
            return None, "Reorder request was updated by another user; reload and retry"
        row.status = ReorderStatus(data["status"])
        row.version += 1
        await self.db.flush()
        return row, None

    async def receive_reorder(self, request_id, organization_id, data, current_user_id):
        """Atomically append receipt history, create stock, and advance status."""
        row = await self.db.scalar(
            select(ReorderRequest)
            .where(
                ReorderRequest.id == str(request_id),
                ReorderRequest.organization_id == str(organization_id),
            )
            .with_for_update()
        )
        if not row:
            return None, "Reorder request not found"
        prior = await self.db.scalar(
            select(ReorderReceipt).where(
                ReorderReceipt.reorder_request_id == row.id,
                ReorderReceipt.idempotency_key == data["idempotency_key"],
            )
        )
        if prior:
            return None, "This receipt has already been recorded"
        if row.version != data["expected_version"]:
            return None, "Reorder request was updated by another user; reload and retry"
        if row.status not in {ReorderStatus.ORDERED, ReorderStatus.PARTIALLY_RECEIVED}:
            return None, (
                f"This request is {row.status.value.replace('_', ' ')}, so stock "
                "cannot be received against it"
            )
        if not row.item_id:
            return None, "Link an inventory item before receiving stock"
        outstanding = row.quantity_requested - row.quantity_received
        if data["quantity"] > outstanding and not data.get("confirm_over_receipt"):
            return (
                None,
                f"Quantity exceeds the outstanding quantity ({outstanding}); confirm over-receipt",
            )
        # Lock the item row before crediting on-hand stock: without this,
        # a concurrent issuance's read-modify-write of the same `quantity`
        # column can be silently overwritten by this one (Pitfall #27).
        item = await self._get_item_locked(UUID(str(row.item_id)), organization_id)
        if not item:
            return None, "Linked inventory item not found"
        if not item.active:
            # Its stock is on no list, so the delivery would vanish.
            return None, (
                f"{item.name} is retired. Link the request to an active item "
                "before receiving stock"
            )
        # Before the lot below exists, not after: creating it is what flips
        # this item to the lot ledger, and from that moment every reader stops
        # consulting item.quantity. A cupboard counted in the column — ten
        # pairs of gloves recorded by hand — would otherwise vanish the instant
        # a five-unit delivery was received against it, leaving five issuable
        # where there are fifteen, and low-stock alerts firing on a full shelf.
        await self._carry_forward_column_stock(
            str(organization_id), [str(row.item_id)], current_user_id
        )
        lot = InventoryLot(
            organization_id=str(organization_id),
            inventory_item_id=row.item_id,
            lot_number=data.get("lot_number"),
            expiration_date=data.get("expiration_date"),
            quantity=data["quantity"],
            received_date=await resolve_org_today(self.db, organization_id),
            storage_location=data["storage_location"],
            unit_cost=data["unit_cost"],
            created_by=current_user_id,
        )
        note_stock_change(
            lot,
            StockMovementReason.RECEIVED,
            actor_id=current_user_id,
            detail=(
                f"PO {row.purchase_order_number}" if row.purchase_order_number else None
            ),
        )
        self.db.add(lot)
        await self.db.flush()
        receipt = ReorderReceipt(
            organization_id=str(organization_id),
            reorder_request_id=row.id,
            inventory_lot_id=lot.id,
            idempotency_key=data["idempotency_key"],
            quantity=data["quantity"],
            unit_cost=data["unit_cost"],
            storage_location=data["storage_location"],
            received_by=current_user_id,
        )
        self.db.add(receipt)
        # Deliberately NOT crediting item.quantity as well. The lot above is
        # the record for these units; issuance and the equipment-check swap
        # both draw from lots for a lot-stocked item, so a second credit here
        # let the same delivery be dispensed twice.
        row.quantity_received += data["quantity"]
        row.actual_unit_cost = data["unit_cost"]
        row.status = (
            ReorderStatus.RECEIVED
            if row.quantity_received >= row.quantity_requested
            else ReorderStatus.PARTIALLY_RECEIVED
        )
        row.received_at = (
            datetime.now(timezone.utc) if row.status == ReorderStatus.RECEIVED else None
        )
        row.version += 1
        await self.db.flush()
        return row, None

    async def delete_reorder_request(
        self, request_id: UUID, organization_id: UUID | str
    ) -> Optional[str]:
        """Delete a reorder request (only if pending)."""
        reorder = await self.get_reorder_request(request_id, organization_id)
        if not reorder:
            return "Reorder request not found"
        if reorder.status != ReorderStatus.PENDING:
            return "Only pending reorder requests can be deleted"
        # INV2-44: a received order corrected back to Pending is still a
        # received order. Deleting it cascades its receipts away, after which
        # the lots it brought in read as deletable too.
        receipts = await self.db.scalar(
            select(func.count(ReorderReceipt.id)).where(
                ReorderReceipt.reorder_request_id == reorder.id
            )
        )
        if (reorder.quantity_received or 0) > 0 or receipts:
            return (
                "This order has stock received against it, so it cannot be "
                "deleted. Cancel it instead."
            )
        await self.db.delete(reorder)
        await self.db.flush()
        return None

    # ============================================
    # Variant Group Methods
    # ============================================

    async def create_variant_group(
        self,
        organization_id: UUID | str,
        data: dict,
        created_by: Optional[UUID] = None,
    ) -> Tuple[Optional[ItemVariantGroup], Optional[str]]:
        """Create a variant group for grouping pool item variants."""
        try:
            # XC-1: category_id is client-supplied. The group itself is
            # org-stamped, so a foreign id cannot be read back directly — but it
            # persists a reference to another org's category, which then follows
            # the group's items into the detail response.
            await assert_in_org(
                self.db,
                InventoryCategory,
                data.get("category_id"),
                organization_id,
                allow_none=True,
                label="category",
            )
            group = ItemVariantGroup(
                organization_id=str(organization_id),
                name=data["name"],
                description=data.get("description"),
                category_id=(
                    str(data["category_id"]) if data.get("category_id") else None
                ),
                base_price=data.get("base_price"),
                base_replacement_cost=data.get("base_replacement_cost"),
                unit_of_measure=data.get("unit_of_measure"),
                created_by=str(created_by) if created_by else None,
            )
            self.db.add(group)
            await self.db.flush()
            await self.db.refresh(group)
            return group, None
        except Exception as e:
            logger.error(f"Error creating variant group: {e}")
            return None, str(e)

    async def get_variant_groups(
        self, organization_id: UUID | str, active_only: bool = True
    ) -> List[ItemVariantGroup]:
        """List variant groups for an organization."""
        query = select(ItemVariantGroup).where(
            ItemVariantGroup.organization_id == str(organization_id)
        )
        if active_only:
            query = query.where(ItemVariantGroup.active.is_(True))
        query = query.order_by(ItemVariantGroup.name)
        result = await self.db.execute(query)
        groups = list(result.scalars().all())
        await self._attach_variant_counts(str(organization_id), groups)
        return groups

    async def _attach_variant_counts(
        self, organization_id: str, groups: List[ItemVariantGroup]
    ) -> None:
        """Hang the active-item and out-of-stock counts on each group.

        Transient attributes for the list response, like ``_attach_lot_stock``.
        """
        if not groups:
            return
        result = await self.db.execute(
            select(InventoryItem).where(
                InventoryItem.organization_id == organization_id,
                InventoryItem.variant_group_id.in_([str(g.id) for g in groups]),
                InventoryItem.active.is_(True),
            )
        )
        items = list(result.scalars().all())
        await self._attach_lot_stock(organization_id, items)
        totals: Dict[str, int] = {}
        empty: Dict[str, int] = {}
        for item in items:
            key = str(item.variant_group_id)
            totals[key] = totals.get(key, 0) + 1
            if self._units_on_shelf(item) == 0:
                empty[key] = empty.get(key, 0) + 1
        for group in groups:
            group.item_count = totals.get(str(group.id), 0)
            group.out_of_stock_count = empty.get(str(group.id), 0)

    @classmethod
    def _units_on_shelf(cls, item: InventoryItem) -> int:
        """Units held in stores, as the stock matrix counts them.

        Needs ``_attach_lot_stock`` first: a lot-stocked item's ``quantity`` is
        maintained by nothing. A serialized unit counts only while it is in.
        """
        if getattr(item, "is_lot_stocked", False):
            return int(getattr(item, "lot_stock", 0) or 0)
        if cls._enum_value(item.tracking_type) == TrackingType.POOL.value:
            return max(int(item.quantity or 0), 0)
        return 1 if cls._enum_value(item.status) == ItemStatus.AVAILABLE.value else 0

    async def get_variant_group_by_id(
        self, group_id: UUID, organization_id: UUID | str
    ) -> Optional[ItemVariantGroup]:
        """Get a variant group with its member items."""
        query = (
            select(ItemVariantGroup)
            .where(
                ItemVariantGroup.id == str(group_id),
                ItemVariantGroup.organization_id == str(organization_id),
            )
            .options(selectinload(ItemVariantGroup.items))
        )
        result = await self.db.execute(query)
        item_variant_group: Optional[ItemVariantGroup] = result.scalar_one_or_none()
        if item_variant_group:
            await self._attach_lot_stock(
                str(organization_id), list(item_variant_group.items)
            )
        return item_variant_group

    async def update_variant_group(
        self, group_id: UUID, organization_id: UUID | str, data: dict
    ) -> Tuple[Optional[ItemVariantGroup], Optional[str]]:
        """Update a variant group."""
        try:
            group = await self.get_variant_group_by_id(group_id, organization_id)
            if not group:
                return None, "Variant group not found"
            # XC-1: the loop below is a blind setattr over client keys, so
            # category_id must be validated before it lands. The schema bounds
            # which keys can arrive (organization_id is not among them), but it
            # does not bound which *org* the category belongs to.
            if "category_id" in data:
                await assert_in_org(
                    self.db,
                    InventoryCategory,
                    data.get("category_id"),
                    organization_id,
                    allow_none=True,
                    label="category",
                )
            reject_null_for_required(group, data)
            new_name = data.get("name")
            if isinstance(new_name, str):
                new_name = new_name.strip()
                if not new_name:
                    return None, "Group name is required"
                data["name"] = new_name
                renamed = await self._rename_variant_members(
                    group, organization_id, new_name
                )
                if renamed:
                    logger.info(
                        f"Variant group {group.id} renamed; "
                        f"{renamed} member item name(s) updated"
                    )
            for key, value in data.items():
                setattr(group, key, value)
            await self.db.flush()
            await self.db.refresh(group)
            return group, None
        except ValueError as e:
            return None, str(e)
        except Exception as e:
            logger.error(f"Error updating variant group: {e}")
            return None, str(e)

    async def _rename_variant_members(
        self,
        group: ItemVariantGroup,
        organization_id: UUID | str,
        new_name: str,
    ) -> int:
        """Carry a group rename onto the product segment of its members' names.

        The inventory list labels a folded product by the segment before the
        first " — " of each member's own name, and ``create_size_variants``
        finds the group to reuse by name while keying existing variants on that
        same segment. Renaming only the group would leave the list showing the
        old name and the next "add 3XL" run comparing against a product name
        none of its sizes carry.

        Only a member whose product segment matches the group's current name
        (casefolded, as ``_find_variant_group_for_reuse`` matches) is touched.
        A member added to the group under some other name was named on purpose,
        and the size/colour/style tail is never rewritten.

        Raises ``ValueError`` before mutating anything when a new name would
        overflow the 255-character column, so the rename is all-or-nothing.
        """
        old_key = (group.name or "").strip().casefold()
        # Queried rather than read off ``group.items``: that collection is
        # whatever was loaded with the group, and a size generated earlier in
        # the same session need not be in it.
        members = (
            await self.db.execute(
                select(InventoryItem).where(
                    InventoryItem.variant_group_id == str(group.id),
                    InventoryItem.organization_id == str(organization_id),
                )
            )
        ).scalars()
        renames: List[Tuple[InventoryItem, str]] = []
        for item in members:
            name = item.name or ""
            head, sep, tail = name.partition(" — ")
            if head.strip().casefold() != old_key:
                continue
            renamed = f"{new_name}{sep}{tail}" if sep else new_name
            if len(renamed) > 255:
                raise ValueError(
                    f"Renaming would make '{name}' longer than 255 characters"
                )
            if renamed != name:
                renames.append((item, renamed))
        for item, renamed in renames:
            item.name = renamed
        return len(renames)

    async def delete_variant_group(
        self, group_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Soft-delete (deactivate) a variant group."""
        try:
            group = await self.get_variant_group_by_id(group_id, organization_id)
            if not group:
                return False, "Variant group not found"
            group.active = False
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error deleting variant group: {e}")
            return False, str(e)

    # ============================================
    # Equipment Kit Methods
    # ============================================

    async def create_equipment_kit(
        self,
        organization_id: UUID | str,
        data: dict,
        created_by: Optional[UUID] = None,
    ) -> Tuple[Optional[EquipmentKit], Optional[str]]:
        """Create an equipment kit template with its items."""
        try:
            kit = EquipmentKit(
                organization_id=str(organization_id),
                name=data["name"],
                description=data.get("description"),
                restricted_to_roles=data.get("restricted_to_roles"),
                min_rank_order=data.get("min_rank_order"),
                created_by=str(created_by) if created_by else None,
            )
            self.db.add(kit)
            await self.db.flush()

            line_items_data = data.get("line_items", [])
            for idx, item_data in enumerate(line_items_data):
                # INV-4 (XC-1): EquipmentKitItem has no organization_id (it is
                # org-scoped only through its parent kit), so validate its
                # client-supplied child FKs against the caller's org directly.
                await assert_in_org(
                    self.db,
                    InventoryItem,
                    item_data.get("item_id"),
                    organization_id,
                    allow_none=True,
                    label="item",
                )
                await assert_in_org(
                    self.db,
                    InventoryCategory,
                    item_data.get("category_id"),
                    organization_id,
                    allow_none=True,
                    label="category",
                )
                kit_item = EquipmentKitItem(
                    kit_id=kit.id,
                    item_id=(
                        str(item_data["item_id"]) if item_data.get("item_id") else None
                    ),
                    category_id=(
                        str(item_data["category_id"])
                        if item_data.get("category_id")
                        else None
                    ),
                    item_name=item_data["item_name"],
                    quantity=item_data.get("quantity", 1),
                    size_selectable=item_data.get("size_selectable", False),
                    optional=item_data.get("optional", False),
                    sort_order=idx,
                )
                self.db.add(kit_item)

            await self.db.flush()
            await self.db.refresh(kit)
            return kit, None
        except Exception as e:
            logger.error(f"Error creating equipment kit: {e}")
            return None, str(e)

    async def get_equipment_kits(
        self, organization_id: UUID | str, active_only: bool = True
    ) -> List[EquipmentKit]:
        """List equipment kits for an organization.

        Line items are eager-loaded so the caller can report how many each kit
        holds — the list card shows that count, and without them every kit read
        "0 items".
        """
        query = select(EquipmentKit).where(
            EquipmentKit.organization_id == str(organization_id)
        )
        if active_only:
            query = query.where(EquipmentKit.active.is_(True))
        query = query.order_by(EquipmentKit.name).options(
            selectinload(EquipmentKit.line_items)
        )
        result = await self.db.execute(query)
        return list(result.scalars().all())

    async def get_equipment_kit_by_id(
        self, kit_id: UUID, organization_id: UUID | str, active_only: bool = False
    ) -> Optional[EquipmentKit]:
        """Get a kit with its items.

        ``active_only`` treats a deleted (deactivated) kit as not found. Reading
        and editing one stays possible — that is how it is inspected or
        reactivated — but issuing from it must not be.
        """
        query = (
            select(EquipmentKit)
            .where(
                EquipmentKit.id == str(kit_id),
                EquipmentKit.organization_id == str(organization_id),
            )
            .options(selectinload(EquipmentKit.line_items))
        )
        if active_only:
            query = query.where(EquipmentKit.active.is_(True))
        result = await self.db.execute(query)
        equipment_kit: Optional[EquipmentKit] = result.scalar_one_or_none()
        return equipment_kit

    async def update_equipment_kit(
        self, kit_id: UUID, organization_id: UUID | str, data: dict
    ) -> Tuple[Optional[EquipmentKit], Optional[str]]:
        """Update a kit's metadata and, when supplied, replace its line items."""
        try:
            kit = await self.get_equipment_kit_by_id(kit_id, organization_id)
            if not kit:
                return None, "Equipment kit not found"
            line_items_data = data.pop("line_items", None)
            reject_null_for_required(kit, data)
            for key, value in data.items():
                setattr(kit, key, value)
            if line_items_data is not None:
                replacement_items = []
                for idx, item_data in enumerate(line_items_data):
                    await assert_in_org(
                        self.db,
                        InventoryItem,
                        item_data.get("item_id"),
                        organization_id,
                        allow_none=True,
                        label="item",
                    )
                    await assert_in_org(
                        self.db,
                        InventoryCategory,
                        item_data.get("category_id"),
                        organization_id,
                        allow_none=True,
                        label="category",
                    )
                    replacement_items.append(
                        EquipmentKitItem(
                            kit_id=kit.id,
                            item_id=(
                                str(item_data["item_id"])
                                if item_data.get("item_id")
                                else None
                            ),
                            category_id=(
                                str(item_data["category_id"])
                                if item_data.get("category_id")
                                else None
                            ),
                            item_name=item_data["item_name"],
                            quantity=item_data.get("quantity", 1),
                            size_selectable=item_data.get("size_selectable", False),
                            optional=item_data.get("optional", False),
                            sort_order=idx,
                        )
                    )
                kit.line_items = replacement_items
            await self.db.flush()
            await self.db.refresh(kit)
            return kit, None
        except Exception as e:
            logger.error(f"Error updating equipment kit: {e}")
            return None, str(e)

    async def delete_equipment_kit(
        self, kit_id: UUID, organization_id: UUID | str
    ) -> Tuple[bool, Optional[str]]:
        """Soft-delete (deactivate) an equipment kit template."""
        try:
            kit = await self.get_equipment_kit_by_id(kit_id, organization_id)
            if not kit:
                return False, "Equipment kit not found"
            kit.active = False
            await self.db.commit()
            return True, None
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Error deleting equipment kit: {e}")
            return False, str(e)

    def _kit_catalog_query(self, organization_id: UUID | str):
        """Rows a kit line may resolve to: active, unretired, in this org."""
        return select(InventoryItem).where(
            InventoryItem.organization_id == str(organization_id),
            InventoryItem.active.is_(True),
            InventoryItem.status != ItemStatus.RETIRED,
        )

    @classmethod
    def _kit_variant_label(cls, variant: Dict[str, Any]) -> str:
        """One variant as a quartermaster reads it: "L — Red — Men's"."""
        parts = [variant.get("size_label"), variant.get("color")]
        parts.append(variant.get("style_label"))
        return " — ".join(str(part) for part in parts if part) or "Standard"

    @classmethod
    def _kit_product_payload(
        cls, product: Dict[str, Any], rows: List[InventoryItem]
    ) -> Dict[str, Any]:
        """A grouped product, with every row id mapped back to its variant.

        A variant's ``item_id`` is one representative row, but a kit line saved
        before products existed may point at any row of the product (another
        unit of the same serialized radio, say). ``item_ids`` lets the editor
        recognise those as this product and this variant.
        """
        ids_by_variant: Dict[Tuple[str, str, str, str], List[str]] = {}
        for row in rows:
            ids_by_variant.setdefault(cls._variant_key(row), []).append(row.id)
        key_of = {row.id: cls._variant_key(row) for row in rows}
        variants = []
        for variant in product["variants"]:
            key = key_of.get(variant["item_id"])
            variants.append(
                {
                    "item_id": variant["item_id"],
                    "item_ids": (ids_by_variant[key] if key else [variant["item_id"]]),
                    "label": cls._kit_variant_label(variant),
                    "size_label": variant["size_label"],
                    "available": variant["available"],
                }
            )
        return {
            "key": product["key"],
            "name": product["name"],
            "category_id": product["category_id"],
            "category_name": product["category_name"],
            "has_sizes": product["has_sizes"],
            "variants": variants,
        }

    async def get_kit_product_options(
        self, organization_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """The catalog as products, for choosing what a kit line hands out.

        A kit is a template issued to many members, so a line names a product
        ("Blauer Jacket") rather than one of its sizes; the size is settled per
        member when the kit is issued. Listing every size/colour row made the
        quartermaster pick a size for a member who did not exist yet.
        """
        query = (
            self._kit_catalog_query(organization_id)
            .options(
                selectinload(InventoryItem.category),
                selectinload(InventoryItem.variant_group),
            )
            .order_by(InventoryItem.name.asc(), InventoryItem.id.asc())
            .limit(self._REQUESTABLE_ROW_CAP)
        )
        rows = list((await self.db.execute(query)).scalars().unique().all())
        await self._attach_lot_stock(str(organization_id), rows)
        rows_by_product: Dict[str, List[InventoryItem]] = {}
        for row in rows:
            rows_by_product.setdefault(self._product_key(row), []).append(row)
        options = [
            self._kit_product_payload(product, rows_by_product[product["key"]])
            for product in self._group_requestable(rows)
        ]
        options.sort(key=lambda option: option["name"].casefold())
        return options

    async def _kit_line_product(
        self,
        kit_item: EquipmentKitItem,
        organization_id: UUID | str,
        prefs: Optional[MemberSizePreferences],
    ) -> Tuple[Optional[Dict[str, Any]], Set[str]]:
        """The product behind a kit line, sized for a member, plus its row ids.

        Resolves through the stored row: every row sharing its product is a
        size the line may be issued in. Returns ``(None, set())`` when the
        stored row is gone, which the caller treats as a missing item.
        """
        if not kit_item.item_id:
            return None, set()
        referenced = await self.get_item_by_id(kit_item.item_id, organization_id)
        if referenced is None:
            return None, set()
        query = self._narrow_to_variant_siblings(
            self._kit_catalog_query(organization_id).options(
                selectinload(InventoryItem.category),
                selectinload(InventoryItem.variant_group),
            ),
            referenced,
        )
        key = self._product_key(referenced)
        siblings = [
            row
            for row in (await self.db.execute(query)).scalars().unique().all()
            if self._product_key(row) == key
        ]
        if not siblings:
            return None, set()
        await self._attach_lot_stock(str(organization_id), siblings)
        products = self._group_requestable(siblings)
        product = products[0] if products else None
        if product is None:
            return None, set()
        if kit_item.size_selectable:
            self._apply_member_size(product, prefs)
        payload = self._kit_product_payload(product, siblings)
        payload["member_size"] = product.get("member_size")
        suggested = product.get("suggested_variant")
        payload["suggested_item_id"] = suggested["item_id"] if suggested else None
        return payload, {row.id for row in siblings}

    async def _kit_pick_allowed(
        self, kit_item: EquipmentKitItem, item_id: str, organization_id: UUID | str
    ) -> bool:
        """Whether ``item_id`` may be issued for a line that names no item.

        Any catalog item in this department, held to the line's category when
        it names one.
        """
        query = (
            self._kit_catalog_query(organization_id)
            .with_only_columns(InventoryItem.id)
            .where(InventoryItem.id == item_id)
        )
        if kit_item.category_id:
            query = query.where(InventoryItem.category_id == str(kit_item.category_id))
        return await self.db.scalar(query) is not None

    async def _kit_line_draws(
        self,
        item: InventoryItem,
        quantity: int,
        organization_id: UUID | str,
        *,
        picked: bool,
    ) -> Tuple[List[Tuple[InventoryItem, int]], Optional[str]]:
        """The rows a kit line hands out, with the units taken from each.

        A catalog choice can stand for several rows: pool stock kept in more
        than one place, or serialized units, which are one row each. A line
        for two radios takes two of them. A line that names its own pool row
        draws on that row alone.
        """
        serialized = item.tracking_type != TrackingType.POOL
        if not picked and not (serialized and quantity > 1):
            return [(item, quantity)], None
        identity = self._variant_identity(item)
        query = self._narrow_to_variant_siblings(
            self._kit_catalog_query(organization_id).options(
                selectinload(InventoryItem.variant_group)
            ),
            item,
        )
        rows = [
            row
            for row in (await self.db.execute(query)).scalars().unique().all()
            if self._variant_identity(row) == identity
        ]
        await self._attach_lot_stock(str(organization_id), rows)
        rows.sort(key=lambda row: (row.id != item.id, row.id))
        draws: List[Tuple[InventoryItem, int]] = []
        left = quantity
        for row in rows:
            units = min(left, self._requestable_available(row))
            if units > 0:
                draws.append((row, units))
                left -= units
        if left > 0:
            return [], (
                f"Insufficient stock of {item.name}: {quantity - left} available, "
                f"{quantity} needed"
            )
        return draws, None

    async def get_kit_issue_plan(
        self,
        kit_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
    ) -> Tuple[Optional[Dict[str, Any]], Optional[str]]:
        """What issuing *kit_id* to *user_id* would hand over, line by line.

        A size-selectable line defaults to the member's recorded size. When
        the member has none on file, or nothing stocked matches it, the line
        comes back with no selection rather than an arbitrary size, so the
        quartermaster is asked instead of a wrong jacket going out.
        """
        kit = await self.get_equipment_kit_by_id(
            kit_id, organization_id, active_only=True
        )
        if not kit:
            return None, "Equipment kit not found"
        if not await is_in_org(self.db, User, user_id, organization_id):
            return None, "Member not found"

        prefs = await self.get_member_size_preferences(user_id, organization_id)
        lines: List[Dict[str, Any]] = []
        for kit_item in sorted(kit.line_items, key=lambda li: li.sort_order or 0):
            product, _ = await self._kit_line_product(kit_item, organization_id, prefs)
            line: Dict[str, Any] = {
                "line_id": kit_item.id,
                "item_name": kit_item.item_name,
                "quantity": kit_item.quantity,
                "optional": bool(kit_item.optional),
                "size_selectable": bool(kit_item.size_selectable),
                "issuable": product is not None,
                "category_id": kit_item.category_id,
                "member_size": None,
                "selected_item_id": None,
                "variants": [],
            }
            if product is not None:
                line["variants"] = product["variants"]
                if kit_item.size_selectable:
                    line["member_size"] = product["member_size"]
                    if product["suggested_item_id"]:
                        line["selected_item_id"] = product["suggested_item_id"]
                    elif len(product["variants"]) == 1:
                        line["selected_item_id"] = product["variants"][0]["item_id"]
                else:
                    line["selected_item_id"] = kit_item.item_id
            lines.append(line)
        return {"kit_id": kit.id, "user_id": str(user_id), "lines": lines}, None

    async def issue_kit_to_member(
        self,
        kit_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        issued_by: UUID,
        selections: Optional[Dict[str, str]] = None,
        idempotency_key: Optional[str] = None,
        skipped_lines: Optional[Set[str]] = None,
        left_out: Optional[List[str]] = None,
    ) -> Tuple[int, Optional[str]]:
        """Issue all items in a kit to a member. A deleted kit is not found.

        ``skipped_lines`` are optional lines the member does not need. The
        name of an optional line that could not be issued is added to
        ``left_out``, so the caller can say it did not go out.

        ``selections`` maps a line id to the row the quartermaster chose for
        it, which must be a size of that line's own product. A size-selectable
        line with no selection falls back to the member's recorded size, then
        to the row stored on the line.

        A line that names no item in the catalog (a category-only line, or one
        whose item was deleted) takes the item picked for it in ``selections``.
        Without a pick, a required one refuses the whole kit and an optional
        one is left out (INV2-61).

        Returns how many items were issued. A resend with the same
        ``idempotency_key`` answers with the first one's count.
        """
        try:
            claim, prior = await self._claim_stock_request(
                organization_id, StockRequestKind.KIT_ISSUE, idempotency_key, kit_id
            )
        except StockRequestKeyReusedError as e:
            return 0, str(e)
        if prior is not None:
            return len(prior), None
        issuances, error = await self._issue_kit_to_member(
            kit_id,
            user_id,
            organization_id,
            issued_by,
            selections,
            claim,
            skipped_lines or set(),
            [] if left_out is None else left_out,
        )
        if error or issuances is None:
            await self._release_stock_request(claim)
            return 0, error or "The kit could not be issued"
        return len(issuances), None

    async def _issue_kit_to_member(
        self,
        kit_id: UUID,
        user_id: UUID,
        organization_id: UUID | str,
        issued_by: UUID,
        selections: Optional[Dict[str, str]],
        claim: Optional[_StockClaim],
        skipped_lines: Set[str],
        left_out: List[str],
    ) -> Tuple[Optional[List[ItemIssuance | ItemAssignment]], Optional[str]]:
        try:
            kit = await self.get_equipment_kit_by_id(
                kit_id, organization_id, active_only=True
            )
            if not kit:
                return None, "Equipment kit not found"

            # XC-1: validate the member once up front (the per-item issue/assign
            # calls below each re-check, but this fails fast with a clear message
            # before any item is issued).
            if not await is_in_org(self.db, User, user_id, organization_id):
                return None, "Member not found"

            selections = {str(k): str(v) for k, v in (selections or {}).items()}
            line_ids = {line.id for line in kit.line_items}
            unknown = set(selections) - line_ids
            if unknown:
                return None, "Size selection refers to a line not in this kit"
            if skipped_lines - {line.id for line in kit.line_items if line.optional}:
                return None, "Only an optional line of this kit can be left out"

            needs_prefs = any(li.size_selectable for li in kit.line_items)
            prefs = (
                await self.get_member_size_preferences(user_id, organization_id)
                if needs_prefs
                else None
            )

            issuances: List[ItemIssuance | ItemAssignment] = []
            for kit_item in kit.line_items:
                chosen = selections.get(kit_item.id)
                product, sibling_ids = await self._kit_line_product(
                    kit_item, organization_id, prefs
                )
                needs_pick = product is None
                if needs_pick and not chosen:
                    if kit_item.optional:
                        continue
                    refusal = f"Pick an item for {kit_item.item_name}"
                    await self.db.rollback()
                    return None, refusal
                if needs_pick and not await self._kit_pick_allowed(
                    kit_item, str(chosen), organization_id
                ):
                    refusal = f"That item cannot be issued for {kit_item.item_name}"
                    await self.db.rollback()
                    return None, refusal

                target_id: str = (
                    str(chosen) if needs_pick else str(kit_item.item_id or "")
                )
                if not needs_pick and (kit_item.size_selectable or chosen):
                    if chosen and not kit_item.size_selectable:
                        return (
                            None,
                            f"{kit_item.item_name} is issued in a fixed size",
                        )
                    if chosen:
                        # The override is bounded to the line's own product:
                        # it changes the size, never what is being issued.
                        if chosen not in sibling_ids:
                            return (
                                None,
                                f"Selected size is not a variant of "
                                f"{kit_item.item_name}",
                            )
                        target_id = chosen
                    elif product and product["suggested_item_id"]:
                        target_id = product["suggested_item_id"]

                if kit_item.id in skipped_lines:
                    continue
                item = await self.get_item_by_id(target_id, organization_id)
                if not item:
                    if not kit_item.optional:
                        return (
                            None,
                            f"Required kit item not found: {kit_item.item_id}",
                        )
                    left_out.append(kit_item.item_name)
                    continue

                # INV2-38: the kit is one unit. Each line runs in its own
                # savepoint without committing, so an optional line that fails
                # leaves nothing half-done behind it, and a required line that
                # fails rolls back every line issued before it -- otherwise
                # the 400 left them issued and a retry issued them again.
                issued: List[ItemIssuance | ItemAssignment] = []
                line = await self.db.begin_nested()
                try:
                    draws, err = await self._kit_line_draws(
                        item, kit_item.quantity, organization_id, picked=needs_pick
                    )
                    for row, units in draws:
                        result: ItemIssuance | ItemAssignment | None
                        if row.tracking_type == TrackingType.POOL:
                            result, err = await self.issue_from_pool(
                                item_id=UUID(row.id),
                                user_id=user_id,
                                organization_id=organization_id,
                                quantity=units,
                                issued_by=issued_by,
                                commit=False,
                            )
                        else:
                            result, err = await self.assign_item_to_user(
                                item_id=UUID(row.id),
                                user_id=user_id,
                                organization_id=organization_id,
                                assigned_by=issued_by,
                                commit=False,
                            )
                        if err:
                            break
                        if result:
                            issued.append(result)
                except Exception as e:
                    err = str(e)

                if err:
                    await line.rollback()
                    if not kit_item.optional:
                        await self.db.rollback()
                        return None, f"Failed to issue kit item: {err}"
                    left_out.append(kit_item.item_name)
                    continue
                await line.commit()
                issuances.extend(issued)

            await self._settle_stock_request(claim, [str(row.id) for row in issuances])
            await self.db.commit()
            return issuances, None
        except Exception as e:
            await self.db.rollback()
            logger.error("Error issuing kit {}: {}", kit_id, e)
            return None, str(e)

    # ============================================
    # Requestable Catalog
    # ============================================

    # Keywords that decide which stored member size a product should default
    # from. Checked against the product name and its category name, most
    # specific domain first, so a "Turnout Coat" filed under "Structural PPE"
    # defaults from the jacket size rather than falling through to shirt.
    _SIZE_FIELD_KEYWORDS: Tuple[Tuple[str, Tuple[str, ...]], ...] = (
        ("boot", ("boot", "shoe", "footwear", "sneaker")),
        ("glove", ("glove", "gauntlet", "mitt")),
        ("hat", ("hat", "cap", "helmet", "beanie", "headwear")),
        ("jacket", ("jacket", "coat", "parka", "vest", "hoodie", "sweatshirt")),
        # Shirts are matched before trousers, and the order is load-bearing:
        # "short" is a substring of "Short Sleeve", so with pants first the
        # commonest summer uniform shirt in the catalog was classified as
        # trousers and offered the member's waist and inseam. Nothing in the
        # shirt list is a substring of a trouser name ("Shorts" contains
        # neither "shirt" nor "sleeve"), so shorts still reach the pant rule.
        ("shirt", ("shirt", "polo", "tee", "t-shirt", "sleeve", "blouse")),
        ("pant", ("pant", "trouser", "short")),
    )

    # Canonical display order for alpha sizes. Numeric sizes sort numerically
    # and anything unrecognised sorts last, alphabetically.
    _ALPHA_SIZE_ORDER = {
        code: index
        for index, code in enumerate(
            ("xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl", "xxxxl")
        )
    }

    # Upper bound on the rows the catalog groups in one call. Grouping happens
    # in Python, so the query cannot be the thing that bounds it -- a LIMIT
    # would cut a product's sizes in half rather than drop whole products. A
    # department's gear catalog is orders of magnitude under this; the cap is
    # here so a runaway import cannot turn one member's request modal into an
    # unbounded read.
    _REQUESTABLE_ROW_CAP = 2000

    @classmethod
    def _variant_sort_key(cls, size: Optional[str]) -> Tuple[int, float, str]:
        """Order variants the way a size chart reads, not alphabetically."""
        key = cls._normalize_size_key(size)
        if not key or key == "one_size":
            return (0, 0.0, "")
        if key in cls._ALPHA_SIZE_ORDER:
            return (1, float(cls._ALPHA_SIZE_ORDER[key]), "")
        try:
            return (2, float(key), "")
        except ValueError:
            return (3, 0.0, key)

    @classmethod
    def _infer_size_field(
        cls, name: str, category_name: Optional[str]
    ) -> Optional[str]:
        """Which stored member size a product should default from, if any."""
        haystack = f"{name} {category_name or ''}".lower()
        for field, keywords in cls._SIZE_FIELD_KEYWORDS:
            if any(keyword in haystack for keyword in keywords):
                return field
        return None

    @staticmethod
    def _product_base_name(item: InventoryItem) -> str:
        """The product name behind a variant row's decorated item name.

        ``create_size_variants`` names its output ``base — Size — Colour —
        Style`` with an em dash, so the segment before the first separator is
        the product. The split is only applied to a row that actually carries
        a variant axis: an item legitimately named "Halligan — 30 inch" has no
        size, colour or style and keeps its whole name.
        """
        name = (item.name or "").strip()
        carries_variant_axis = bool(
            item.size
            or item.standard_size
            or item.color
            or item.style
            or item.style_attributes
        )
        if carries_variant_axis and " — " in name:
            return name.split(" — ")[0].strip() or name
        return name

    @classmethod
    def _requestable_available(cls, item: InventoryItem) -> int:
        """Units of *item* a member could actually be handed today.

        Gated on the same status and condition sets ``issue_from_pool``
        enforces, not merely on the row being active. A pool item in
        maintenance, lost, stolen or in an unserviceable condition still
        carries its ledger quantity, so counting that quantity advertises stock
        the issuance path then refuses — a false "12 on hand" that a member
        requests against and a quartermaster cannot fill.

        Pool stock otherwise reads from whichever ledger is live for the item
        (see ``_attach_lot_stock``); a serialized unit is one unit, and only
        while nobody else holds it.
        """
        if item.status in _UNISSUABLE_STATUSES or item.condition in (
            _UNISSUABLE_CONDITIONS
        ):
            return 0
        if getattr(item, "is_lot_stocked", False):
            return int(getattr(item, "lot_stock", 0) or 0)
        if cls._enum_value(item.tracking_type) == TrackingType.POOL.value:
            return max(int(item.quantity or 0), 0)
        return 1 if cls._enum_value(item.status) == ItemStatus.AVAILABLE.value else 0

    async def get_requestable_catalog(
        self,
        organization_id: UUID | str,
        user: User,
        search: Optional[str] = None,
        category_id: Optional[UUID] = None,
        limit: int = 60,
    ) -> List[Dict[str, Any]]:
        """The gear a member can ask for, grouped into products with sizes.

        The flat item list is the wrong shape for a member: a shirt stocked in
        seven sizes and two colours is fourteen rows of near-identical text,
        and a member who does not know the department's name for a thing gets
        nothing back at all. This returns one entry per product -- variants
        collapsed by size/colour/style, on-hand counts summed -- and matches a
        search against the category and variant-group names as well as the
        item's own, so "shirt" finds a product the catalog calls "Long Sleeve".

        Out-of-stock variants are included deliberately. A request for
        something the department does not currently hold is how the
        quartermaster learns the need exists; hiding it is how the need stays
        invisible.
        """
        query = (
            select(InventoryItem)
            .outerjoin(
                InventoryCategory,
                InventoryCategory.id == InventoryItem.category_id,
            )
            .outerjoin(
                ItemVariantGroup,
                ItemVariantGroup.id == InventoryItem.variant_group_id,
            )
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.active.is_(True),
                InventoryItem.status != ItemStatus.RETIRED,
                # Gear and uniforms only -- medical stock is requested through
                # its own page, as everywhere else in this module.
                self._outside_domains(organization_id, MEDICAL_ITEM_TYPES),
            )
            .options(
                selectinload(InventoryItem.category),
                selectinload(InventoryItem.variant_group),
            )
        )

        if category_id:
            query = query.where(InventoryItem.category_id == str(category_id))

        if search and search.strip():
            term = like_pattern(search.strip())
            query = query.where(
                or_(
                    InventoryItem.name.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.description.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.manufacturer.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.model_number.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.color.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    # The two joins are the point of this endpoint: a member
                    # searches for the kind of thing they need ("uniform",
                    # "polo"), which is the category or the variant group's
                    # name, not the decorated per-size item name.
                    InventoryCategory.name.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    ItemVariantGroup.name.ilike(term, escape=LIKE_ESCAPE_CHAR),
                )
            )

        query = query.order_by(InventoryItem.name.asc(), InventoryItem.id.asc())
        query = query.limit(self._REQUESTABLE_ROW_CAP)

        items = list((await self.db.execute(query)).scalars().unique().all())
        await self._attach_lot_stock(str(organization_id), items)

        eligible = [
            item
            for item in items
            if await self._member_may_request(item, organization_id, user)
        ]

        products = self._group_requestable(eligible)
        prefs = await self.get_member_size_preferences(
            UUID(str(user.id)), organization_id
        )
        for product in products:
            self._apply_member_size(product, prefs)

        products.sort(key=lambda product: product["name"].casefold())
        return products[:limit]

    # ============================================
    # Fulfillment Options
    # ============================================

    def _fulfillment_option(self, item: InventoryItem) -> Dict[str, Any]:
        """One catalog row as the review screen needs to see it."""
        stock_size = self._item_stock_size_value(item)
        return {
            "item_id": item.id,
            "name": item.name,
            "identifier": item.serial_number or item.asset_tag or item.barcode,
            "size": stock_size,
            "size_label": _size_label(stock_size) if stock_size else None,
            "status": self._enum_value(item.status),
            "tracking_type": self._enum_value(item.tracking_type),
            "available": self._requestable_available(item),
            "product_key": self._product_base_name(item).casefold(),
            "identity_key": item.variant_group_id or f"item:{item.id}",
        }

    def _fulfillment_base_query(
        self, organization_id: UUID | str, search: Optional[str]
    ):
        """Rows a fulfilment may draw on, before the request narrows them."""
        query = (
            select(InventoryItem)
            .where(
                InventoryItem.organization_id == str(organization_id),
                InventoryItem.active.is_(True),
                InventoryItem.status != ItemStatus.RETIRED,
                self._outside_domains(organization_id, MEDICAL_ITEM_TYPES),
            )
            .options(selectinload(InventoryItem.category))
        )
        if search and search.strip():
            term = like_pattern(search.strip())
            query = query.where(
                or_(
                    InventoryItem.name.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.serial_number.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.asset_tag.ilike(term, escape=LIKE_ESCAPE_CHAR),
                    InventoryItem.barcode.ilike(term, escape=LIKE_ESCAPE_CHAR),
                )
            )
        return query.order_by(InventoryItem.name.asc(), InventoryItem.id.asc())

    @staticmethod
    def _narrow_to_variant_siblings(query, referenced: InventoryItem):
        """Restrict *query* to rows that could share *referenced*'s variant.

        Coarse on purpose: this is the widest set the exact identity check can
        draw from, expressed in SQL so the whole catalog is not loaded. A
        variant group bounds it when the row has one; otherwise the product is
        name-based within a category, and the name comparison happens in
        Python because the base name is derived, not stored.
        """
        if referenced.variant_group_id:
            return query.where(
                InventoryItem.variant_group_id == referenced.variant_group_id
            )
        if referenced.category_id is None:
            return query.where(InventoryItem.category_id.is_(None))
        return query.where(InventoryItem.category_id == referenced.category_id)

    async def get_fulfillment_options(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        search: Optional[str] = None,
        include_incompatible: bool = False,
        limit: int = 200,
        quantity: Optional[int] = None,
    ) -> Optional[Dict[str, Any]]:
        """The rows a quartermaster may fulfil this request with, already judged.

        Every decision the review screen needs is made here rather than in the
        browser: which rows are eligible, what each one's size and issuable
        count actually are, which row should be preselected, whether the size
        the member asked for is on the shelf at all, and whether the request
        can be fulfilled right now.

        That split is deliberate and was earned. The client previously
        re-derived these rules from copies of ``_SIZE_ALIASES``,
        ``_UNISSUABLE_STATUSES`` and ``_item_stock_size_value``, and the copies
        drifted twice: a size qualifier was dropped, so a plain "10" matched a
        request for "10 (wide)", and the shortage warning forgot the
        product-identity check the preselection had. A copied rule that only
        *usually* agrees is worse than no rule, because nothing fails when it
        stops agreeing. It is also the only way to answer honestly over a
        catalog larger than one page: a client that had fetched 500 of 900
        rows could not tell "nothing is on hand" from "not on this page".

        ``include_incompatible`` serves the substitution override, where the
        quartermaster deliberately browses outside the request. The judgements
        below are always computed over the *narrowed* set even then, so a
        widened browse cannot flip a shortage warning or a suggestion — those
        answer a question about the request, not about what is on screen.
        """
        req = (
            await self.db.execute(
                select(EquipmentRequest).where(
                    EquipmentRequest.id == str(request_id),
                    EquipmentRequest.organization_id == str(organization_id),
                )
            )
        ).scalar_one_or_none()
        if req is None:
            return None

        # Narrowed the way the fulfil dialog narrows: the variant the
        # referenced item stands for when the request names one, otherwise its
        # category. A free-text request names neither, and leaves the whole
        # gear catalog eligible.
        narrowed = self._fulfillment_base_query(organization_id, search)
        referenced = await self._get_requested_variant(req)

        if req.item_id and referenced is not None:
            narrowed = self._narrow_to_variant_siblings(narrowed, referenced)
        elif req.item_id:
            # Unresolvable id (deleted, or another org's): unchanged behaviour,
            # which yields nothing rather than widening to the whole catalog.
            narrowed = narrowed.where(InventoryItem.id == req.item_id)
        elif req.category_id:
            narrowed = narrowed.where(InventoryItem.category_id == req.category_id)

        compatible_items = list(
            (await self.db.execute(narrowed)).scalars().unique().all()
        )
        wanted_quantity = max(int(quantity or req.quantity or 1), 1)
        compatible_items = [
            item
            for item in compatible_items
            if self._fulfillment_incompatibility(item, req, referenced, wanted_quantity)
            is None
        ]
        await self._attach_lot_stock(str(organization_id), compatible_items)
        compatible = [self._fulfillment_option(item) for item in compatible_items]

        wanted_size = self._normalize_size_key(req.requested_size)
        wanted_qualifier = self._size_qualifier(req.requested_size)
        wanted_product = (req.item_name or "").strip().casefold()

        def matches_size(option: Dict[str, Any]) -> bool:
            if not wanted_size:
                return False
            stocked = option["size"]
            return (
                self._normalize_size_key(stocked) == wanted_size
                and self._size_qualifier(stocked) == wanted_qualifier
            )

        for option in compatible:
            option["compatible"] = True
            option["matches_requested_size"] = matches_size(option)

        # Candidates for the automatic choice: the same product, the same size
        # (qualifier included), and enough of it to cover the quantity the
        # dialog pre-fills. Anything short of that produces a form that submits
        # and fails.
        candidates = [
            option
            for option in compatible
            if option["matches_requested_size"]
            and bool(wanted_product)
            and option["product_key"] == wanted_product
            and option["available"] >= wanted_quantity
        ]
        # Two variant groups in one category may share a display name, and the
        # request preserves only the name. Spanning identities means the
        # member's intent is genuinely unknown, so the choice stays with the
        # quartermaster rather than being settled by row order.
        identities = {option["identity_key"] for option in candidates}
        suggested = candidates[0]["item_id"] if len(identities) == 1 else None

        # Scoped to the requested product, like the preselection: available
        # trousers do not answer a request for a shirt, and a warning
        # suppressed by the wrong garment is how the prompt to order the right
        # one is lost.
        requested_size_available = any(
            option["matches_requested_size"]
            and bool(wanted_product)
            and option["product_key"] == wanted_product
            and option["available"] > 0
            for option in compatible
        )
        can_fulfill_now = any(
            option["available"] >= wanted_quantity for option in compatible
        )

        if include_incompatible:
            everything = list(
                (
                    await self.db.execute(
                        self._fulfillment_base_query(organization_id, search)
                    )
                )
                .scalars()
                .unique()
                .all()
            )
            await self._attach_lot_stock(str(organization_id), everything)
            eligible_ids = {option["item_id"] for option in compatible}
            listed = []
            for item in everything:
                option = self._fulfillment_option(item)
                option["compatible"] = option["item_id"] in eligible_ids
                option["matches_requested_size"] = matches_size(option)
                listed.append(option)
        else:
            listed = compatible

        # Ordered before the cap, so truncation drops the rows least likely to
        # be chosen rather than whatever sorts last by name: the requested size
        # first, then anything issuable, then alphabetically.
        listed.sort(
            key=lambda option: (
                not option["matches_requested_size"],
                option["available"] <= 0,
                (option["name"] or "").casefold(),
                option["item_id"],
            )
        )
        truncated = len(listed) > limit
        listed = listed[:limit]
        for option in listed:
            option.pop("product_key", None)
            option.pop("identity_key", None)

        return {
            "request_id": req.id,
            "requested_size": req.requested_size,
            "quantity": wanted_quantity,
            "suggested_item_id": suggested,
            "requested_size_available": requested_size_available,
            "can_fulfill_now": can_fulfill_now,
            "truncated": truncated,
            "options": listed,
        }

    async def get_requestable_categories(
        self, organization_id: UUID | str, user: User
    ) -> List[Dict[str, str]]:
        """Categories that actually hold requestable gear.

        Browsing is the point of the request form, so the chips have to be the
        department's own words for its stock. Categories with nothing in them
        are dropped: an empty chip reads as a broken filter.
        """
        rows = (
            await self.db.execute(
                select(
                    InventoryCategory.id,
                    InventoryCategory.name,
                    InventoryItem.min_rank_order,
                    InventoryItem.restricted_to_positions,
                )
                .join(InventoryItem, InventoryItem.category_id == InventoryCategory.id)
                .where(
                    InventoryCategory.organization_id == str(organization_id),
                    InventoryCategory.item_type.notin_(list(MEDICAL_ITEM_TYPES)),
                    InventoryItem.organization_id == str(organization_id),
                    InventoryItem.active.is_(True),
                    InventoryItem.status != ItemStatus.RETIRED,
                )
                .order_by(InventoryCategory.name.asc())
            )
        ).all()

        # Eligibility-filtered, for the same reason the product list is: a
        # category holding nothing but rank- or position-restricted gear would
        # otherwise appear as a chip that discloses the restricted stock exists
        # and then filters to an empty list. The restriction columns are
        # carried on the row so the check runs without a second query.
        offered: Dict[str, str] = {}
        for category_id, name, min_rank_order, restricted_positions in rows:
            if category_id in offered:
                continue
            if await self._passes_restrictions(
                min_rank_order, restricted_positions, organization_id, user
            ):
                offered[category_id] = name
        return [{"id": cid, "name": name} for cid, name in offered.items()]

    async def _member_may_request(
        self, item: InventoryItem, organization_id: UUID | str, user: User
    ) -> bool:
        """Whether *user* clears an item's rank/position restriction.

        Mirrors the check ``POST /inventory/requests`` enforces -- either
        qualifier grants access. Applying it here as well is not belt and
        braces: without it the modal lists gear the member is then refused at
        submit, and the restricted item's existence leaks to everyone.
        """
        return await self._passes_restrictions(
            item.min_rank_order, item.restricted_to_positions, organization_id, user
        )

    async def member_clears_restrictions(
        self, item: InventoryItem, organization_id: UUID | str, user: User
    ) -> bool:
        """Public form of the rank/position restriction rule, for callers
        outside this service that hand an item to a member themselves (the
        self-service kiosk). One rule, so the kiosk cannot let a member take
        what the request catalog would refuse them."""
        return await self._member_may_request(item, organization_id, user)

    async def restriction_namer(
        self, organization_id: str, items: Iterable[InventoryItem]
    ) -> Callable[[InventoryItem], Dict[str, Any]]:
        """Name the rank and positions a request restriction stores as codes.

        The rank column holds a sort order and a member passes at or above it,
        so the name is the most junior rank that still does. A code nothing
        answers to any more is returned as stored rather than dropped.
        """
        restricted = [
            i
            for i in items
            if i.min_rank_order is not None or i.restricted_to_positions
        ]
        ranks: List[Tuple[int, str]] = []
        positions: Dict[str, str] = {}
        if restricted:
            rank_rows = await self.db.execute(
                select(OperationalRank.sort_order, OperationalRank.display_name)
                .where(OperationalRank.organization_id == organization_id)
                .order_by(OperationalRank.sort_order)
            )
            ranks = [(order, name) for order, name in rank_rows]
            position_rows = await self.db.execute(
                select(Position.slug, Position.name).where(
                    Position.organization_id == organization_id
                )
            )
            positions = {slug: name for slug, name in position_rows}

        def names(item: InventoryItem) -> Dict[str, Any]:
            limit = item.min_rank_order
            passing = (
                [name for order, name in ranks if order <= limit]
                if limit is not None
                else []
            )
            return {
                "min_rank_name": passing[-1] if passing else None,
                "restricted_position_names": [
                    positions.get(slug, slug)
                    for slug in item.restricted_to_positions or []
                ],
            }

        return names

    async def _passes_restrictions(
        self,
        min_rank_order: Optional[int],
        restricted_positions: Optional[List[str]],
        organization_id: UUID | str,
        user: User,
    ) -> bool:
        """The restriction rule itself, over the two columns that carry it.

        Taken as loose values rather than an item so the category chips can
        apply exactly the same rule from a projected row -- one implementation,
        because two would drift and the disclosure this closes is the kind that
        reopens silently.
        """
        positions = restricted_positions or []
        if min_rank_order is None and not positions:
            return True

        if min_rank_order is not None:
            rank_order = await self._member_rank_order(organization_id, user)
            if rank_order is not None and rank_order <= min_rank_order:
                return True

        if positions:
            slugs = await self._member_position_slugs(organization_id, user)
            if slugs & set(positions):
                return True

        return False

    async def _member_rank_order(
        self, organization_id: UUID | str, user: User
    ) -> Optional[int]:
        """The caller's rank sort order, resolved once per request."""
        cached = self._rank_order_cache
        if cached is not None and cached[0] == str(user.id):
            return cached[1]
        order = None
        if user.rank:
            order = (
                await self.db.execute(
                    select(OperationalRank.sort_order).where(
                        OperationalRank.organization_id == str(organization_id),
                        OperationalRank.rank_code == user.rank,
                    )
                )
            ).scalar_one_or_none()
        self._rank_order_cache = (str(user.id), order)
        return order

    async def _member_position_slugs(
        self, organization_id: UUID | str, user: User
    ) -> Set[str]:
        """The caller's position slugs, their rank's included, once per request."""
        cached = self._position_slug_cache
        if cached is not None and cached[0] == str(user.id):
            return cached[1]
        slugs = set(
            (
                await self.db.execute(
                    select(Position.slug)
                    .join(User, member_holds_position())
                    .where(
                        User.id == str(user.id),
                        Position.organization_id == str(organization_id),
                    )
                )
            )
            .scalars()
            .all()
        )
        if user.rank in permission_registry.RANK_MIRRORING_POSITION_SLUGS:
            # A Chief normally has the rank and no position row of that name.
            slugs.add(str(user.rank))
        self._position_slug_cache = (str(user.id), slugs)
        return slugs

    @classmethod
    def _product_key(cls, item: InventoryItem) -> str:
        """The product a catalog row belongs to.

        A variant group is the product when the row has one; otherwise rows are
        gathered by category and by the base name behind a decorated variant
        name ("Duty Shirt — L — Navy" and "Duty Shirt — XL — Navy" are one
        product). ``variant_group_id`` alone is enough to key on: the column is
        ``ondelete="SET NULL"``, so it cannot point at a group that is gone.
        """
        if item.variant_group_id:
            return f"vg:{item.variant_group_id}"
        base_name = cls._product_base_name(item)
        return f"nm:{item.category_id or ''}:{base_name.casefold()}"

    @classmethod
    def _style_identity(cls, item: InventoryItem) -> str:
        """The garment's full style, as one comparable string.

        The primary ``style`` alone is not an identity: a men's polo and a
        women's polo both store ``polo``, so keying on it would collapse two
        different garments into one catalog line, sum their stock, and let a
        request raised against one be answered from the other (CLAUDE.md
        pitfall #29). Falls back to the scalar column for rows written before
        ``style_attributes`` existed, which makes this identical to the old key
        for every pre-existing row.
        """
        attributes = normalize_style_attributes(item.style_attributes)
        if not attributes:
            scalar = cls._enum_value(item.style)
            attributes = [scalar] if scalar else []
        return ",".join(attributes)

    @classmethod
    def _normalized_variant_key(
        cls, size: Optional[str], color: Optional[str], style: str
    ) -> Tuple[str, str, str, str]:
        return (
            cls._normalize_size_key(size),
            (color or "").casefold(),
            style,
            cls._size_qualifier(size),
        )

    @classmethod
    def _variant_key(cls, item: InventoryItem) -> Tuple[str, str, str, str]:
        """The variant a catalog row collapses into, within its product.

        Size, colour and style, normalised. Rows sharing this are one line to
        the member: ten serialized radios read as "7 available", not as ten
        indistinguishable rows.
        """
        return cls._normalized_variant_key(
            cls._item_stock_size_value(item),
            item.color,
            cls._style_identity(item),
        )

    @classmethod
    def _variant_identity(cls, item: InventoryItem) -> Tuple[str, str, str, str, str]:
        """Product and variant together — the row-set the catalog showed as one."""
        return (cls._product_key(item),) + cls._variant_key(item)

    async def _get_requested_variant(
        self, req: EquipmentRequest
    ) -> Optional[InventoryItem]:
        if not req.item_id:
            return None
        # A retired row can still identify the variant the member requested.
        return (
            await self.db.execute(
                select(InventoryItem).where(
                    InventoryItem.id == req.item_id,
                    InventoryItem.organization_id == req.organization_id,
                )
            )
        ).scalar_one_or_none()

    @classmethod
    def _fulfillment_incompatibility(
        cls,
        item: InventoryItem,
        req: EquipmentRequest,
        referenced: Optional[InventoryItem],
        quantity: int,
    ) -> Optional[str]:
        if quantity > 1 and item.tracking_type != TrackingType.POOL:
            return "A single individual item cannot fulfill multiple units"
        if req.item_id and item.id != req.item_id:
            if (
                referenced is None
                or item.organization_id != referenced.organization_id
                or cls._variant_identity(item) != cls._variant_identity(referenced)
            ):
                return "Selected substitute is incompatible with the requested item/category"
        elif (
            not req.item_id and req.category_id and item.category_id != req.category_id
        ):
            return (
                "Selected substitute is incompatible with the requested item/category"
            )
        return None

    @classmethod
    def _group_requestable(cls, items: List[InventoryItem]) -> List[Dict[str, Any]]:
        """Collapse catalog rows into products, and rows into size variants.

        Two levels of collapsing, and both matter. Products group rows that are
        the same thing in different sizes; variants then group the rows *within*
        a product that share a size/colour/style, which is what turns ten
        serialized radios into "Portable Radio -- 7 available" instead of ten
        indistinguishable lines.
        """
        products: Dict[str, Dict[str, Any]] = {}

        for item in items:
            base_name = cls._product_base_name(item)
            product_key = cls._product_key(item)
            if item.variant_group_id and item.variant_group is not None:
                product_name = item.variant_group.name or base_name
            else:
                product_name = base_name

            product = products.get(product_key)
            if product is None:
                product = {
                    "key": product_key,
                    "name": product_name,
                    "description": item.description,
                    "category_id": item.category_id,
                    "category_name": item.category.name if item.category else None,
                    "tracking_type": cls._enum_value(item.tracking_type),
                    "size_field": cls._infer_size_field(
                        product_name, item.category.name if item.category else None
                    ),
                    "member_size": None,
                    "suggested_size": None,
                    "suggested_variant": None,
                    "total_available": 0,
                    "variants": [],
                    "_variants": {},
                }
                products[product_key] = product

            # A product holding any pool row is quantity-requestable; the
            # quantity field on the form keys off this.
            if cls._enum_value(item.tracking_type) == TrackingType.POOL.value:
                product["tracking_type"] = TrackingType.POOL.value

            size_value = cls._item_stock_size_value(item)
            variant_key = cls._variant_key(item)
            available = cls._requestable_available(item)

            variant = product["_variants"].get(variant_key)
            if variant is None:
                variant = {
                    "item_id": item.id,
                    "size": size_value,
                    "size_label": _size_label(size_value) if size_value else None,
                    "color": item.color,
                    "style": cls._enum_value(item.style),
                    # The full attribute list and its label, so a member picking
                    # between a men's and a women's polo can tell them apart —
                    # both carry the primary `style` "polo".
                    "style_attributes": (
                        normalize_style_attributes(item.style_attributes)
                        or ([cls._enum_value(item.style)] if item.style else None)
                    ),
                    "style_label": (
                        format_style_attributes(
                            normalize_style_attributes(item.style_attributes)
                            or ([cls._enum_value(item.style)] if item.style else None)
                        )
                    ),
                    "available": 0,
                }
                product["_variants"][variant_key] = variant
            elif available > 0 and variant["available"] == 0:
                # Point the variant at a row that can actually be handed over.
                # Which row represents a serialized variant is otherwise
                # arbitrary, and an out-of-service unit would be the one the
                # quartermaster is offered at fulfillment.
                variant["item_id"] = item.id

            variant["available"] += available
            product["total_available"] += available

        ordered: List[Dict[str, Any]] = []
        for product in products.values():
            variants = sorted(
                product.pop("_variants").values(),
                key=lambda variant: (
                    cls._variant_sort_key(variant["size"]),
                    (variant["color"] or ""),
                    # Sort on the whole garment, matching _style_identity: two
                    # variants can share a primary style and differ by fit.
                    ",".join(variant["style_attributes"] or []),
                ),
            )
            product["variants"] = variants
            product["has_sizes"] = any(variant["size"] for variant in variants)
            ordered.append(product)
        return ordered

    @staticmethod
    def _size_qualifier(value: Optional[str]) -> str:
        """The parenthetical part of a size, normalised — "" when there is none.

        Separate from :meth:`_normalize_size_key`, which deliberately discards
        it: matching demand to stock wants "10 (wide)" and "10" in the same
        bucket, while *suggesting* one to a member must not treat them as the
        same thing.
        """
        if not value or "(" not in value:
            return ""
        return " ".join(value.split("(", 1)[1].split(")", 1)[0].lower().split())

    @classmethod
    def _member_size_label(cls, value: str) -> str:
        """A member's stored size, written the way the rest of the app writes it.

        Preferences hold "l"/"xl" while every other screen shows "L"/"XL", so
        the raw value shows a member a size the application does not otherwise
        use. Only a value that resolves to a known alpha code is rewritten:
        `_size_label` alone would uppercase a member who typed "Large" into
        "LARGE", and a compound value ("34 x 32", "10 (wide)") carries detail
        that normalising would drop.
        """
        key = cls._normalize_size_key(value)
        if key in cls._ALPHA_SIZE_ORDER:
            return _size_label(key)
        return value

    @classmethod
    def _apply_member_size(
        cls, product: Dict[str, Any], prefs: Optional[MemberSizePreferences]
    ) -> None:
        """Fill in the member's own size and the variant it should preselect.

        ``member_size`` is reported even when nothing matches: a member whose
        boot size is 10.5 in a catalog stocked to 10 needs to see that, and the
        quartermaster needs the request to say it.
        """
        if not product["has_sizes"]:
            return
        member_size = cls._format_needed_size(prefs, product["size_field"])
        if not member_size:
            return
        product["member_size"] = cls._member_size_label(member_size)
        # A qualifier the member carries and the stock does not is a real
        # difference, not noise. `_normalize_size_key` drops the parenthetical
        # so demand can be bucketed against stock, which is right for the
        # planner and wrong here: boot "10 (wide)" would match a plain "10",
        # preselect it, suppress the unstocked option, and submit a request
        # that has silently lost the width — the one thing the quartermaster
        # cannot reconstruct.
        wanted = cls._normalize_size_key(member_size)
        member_qualifier = cls._size_qualifier(member_size)
        candidates = [
            variant
            for variant in product["variants"]
            if variant["size"]
            and cls._normalize_size_key(variant["size"]) == wanted
            and cls._size_qualifier(variant["size"]) == member_qualifier
        ]
        if not candidates:
            return

        # Size alone stopped being enough to choose a variant the moment the
        # style axes made a men's and a women's polo two catalog lines instead
        # of one. Taking the first match is not neutral between them: variants
        # sort by the comma-joined attribute string, so "long_sleeve,mens" sorts
        # before "long_sleeve,womens" and the men's cut would win that tie for
        # every member, forever. A member who recorded their fit gets it; one
        # who did not is steered to a cut that fits anybody rather than to
        # whichever cut sorts first.
        member_fit = cls._member_fit(prefs)
        chosen = None
        if member_fit:
            chosen = next(
                (
                    v
                    for v in candidates
                    if fit_of(v.get("style_attributes")) == member_fit
                ),
                None,
            )
        if chosen is None:
            chosen = next(
                (
                    v
                    for v in candidates
                    if fit_of(v.get("style_attributes")) in (None, FIT_NEUTRAL)
                ),
                None,
            )
        # Falling through to the first candidate keeps the pre-fit behaviour for
        # a catalog that stocks only one cut, which is most of them.
        chosen = chosen or candidates[0]

        product["suggested_size"] = chosen["size"]
        product["suggested_variant"] = chosen

    # ============================================
    # Equipment Request Fulfillment
    # ============================================

    async def fulfill_equipment_request(
        self,
        request_id: UUID,
        organization_id: UUID | str,
        fulfilled_by: UUID | str,
        fulfillment_type: str,
        item_id: Optional[UUID] = None,
        quantity: Optional[int] = None,
        expected_return_at: Optional[datetime] = None,
        override_allowance: bool = False,
        substitution_override_reason: Optional[str] = None,
    ) -> Tuple[Optional[EquipmentRequest], Optional[str]]:
        """Turn an approved equipment request into a real issuance, checkout,
        or assignment, then mark the request fulfilled and link it back to the
        record that satisfied it.

        Pool items must be issued; individual items use the quartermaster's
        explicit checkout or assignment choice. The created record's id
        is stored on the request so the two are traceable to each other.
        """
        committed = False
        try:
            # Read the request (row-locked) to validate it and pull the fields
            # needed to build the fulfillment.
            result = await self.db.execute(
                select(EquipmentRequest)
                .where(
                    EquipmentRequest.id == str(request_id),
                    EquipmentRequest.organization_id == str(organization_id),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
            req = result.scalar_one_or_none()
            if not req:
                return None, "Request not found"

            status_val = self._enum_value(req.status)
            if status_val != RequestStatus.APPROVED.value:
                return None, "Only approved requests can be fulfilled"

            # Keep the claim, holding, and linkage in this transaction. No
            # caller can observe FULFILLED before the holding and link exist.
            claim = await self.db.execute(
                update(EquipmentRequest)
                .where(
                    EquipmentRequest.id == str(request_id),
                    EquipmentRequest.organization_id == str(organization_id),
                    EquipmentRequest.status == RequestStatus.APPROVED,
                )
                .values(
                    status=RequestStatus.FULFILLED,
                    fulfilled_by=str(fulfilled_by),
                    fulfilled_at=datetime.now(timezone.utc),
                )
            )
            if rows_affected(claim) == 0:
                return None, "Only approved requests can be fulfilled"

            target_item_id = item_id or (UUID(req.item_id) if req.item_id else None)
            if not target_item_id:
                return None, "An item must be selected to fulfill this request"

            item = await self.get_item_by_id(target_item_id, organization_id)
            if not item:
                return None, "Selected item not found"

            qty = quantity or req.quantity or 1
            referenced = (
                await self._get_requested_variant(req)
                if req.item_id and item.id != req.item_id
                else None
            )
            incompatibility = self._fulfillment_incompatibility(
                item, req, referenced, qty
            )
            if incompatibility and not (
                substitution_override_reason and substitution_override_reason.strip()
            ):
                return (
                    None,
                    f"{incompatibility}; a documented substitution override is required",
                )

            requester_id = UUID(req.requester_id)
            chosen_fulfillment = self._enum_value(fulfillment_type)
            if chosen_fulfillment not in {"checkout", "assignment", "issuance"}:
                return None, "A valid fulfillment type is required"
            if (
                item.tracking_type == TrackingType.POOL
                and chosen_fulfillment != "issuance"
            ):
                return None, "Pool-tracked stock must be fulfilled through an issuance"
            if (
                item.tracking_type != TrackingType.POOL
                and chosen_fulfillment == "issuance"
            ):
                return (
                    None,
                    "Individual items must be fulfilled through a checkout or assignment",
                )

            holding: ItemIssuance | CheckOutRecord | ItemAssignment | None
            if chosen_fulfillment == "issuance":
                holding, err = await self.issue_from_pool(
                    item_id=target_item_id,
                    user_id=requester_id,
                    organization_id=organization_id,
                    issued_by=fulfilled_by,
                    quantity=qty,
                    reason="Equipment request fulfillment",
                    override_allowance=override_allowance,
                    commit=False,
                )
            elif chosen_fulfillment == "checkout":
                holding, err = await self.checkout_item(
                    item_id=target_item_id,
                    user_id=requester_id,
                    organization_id=organization_id,
                    checked_out_by=fulfilled_by,
                    expected_return_at=expected_return_at,
                    reason="Equipment request fulfillment",
                    commit=False,
                )
            else:
                holding, err = await self.assign_item_to_user(
                    item_id=target_item_id,
                    user_id=requester_id,
                    organization_id=organization_id,
                    assigned_by=fulfilled_by,
                    assignment_type=(
                        AssignmentType.TEMPORARY
                        if expected_return_at
                        else AssignmentType.PERMANENT
                    ),
                    expected_return_date=expected_return_at,
                    reason="Equipment request fulfillment",
                    commit=False,
                )

            if err or holding is None:
                return None, err or "No holding was created"

            req.fulfillment_type = chosen_fulfillment
            req.fulfillment_reference_id = str(holding.id)
            await self.db.commit()
            committed = True
            return req, None
        except Exception as e:
            logger.error(f"Error fulfilling equipment request: {e}")
            return None, str(e)
        finally:
            if not committed:
                await self.db.rollback()

    # ============================================
    # Member Size Preferences Methods
    # ============================================

    async def get_member_size_preferences(
        self, user_id: UUID, organization_id: UUID | str
    ) -> Optional[MemberSizePreferences]:
        """Get a member's size preferences."""
        query = select(MemberSizePreferences).where(
            MemberSizePreferences.user_id == str(user_id),
            MemberSizePreferences.organization_id == str(organization_id),
        )
        result = await self.db.execute(query)
        member_size_preferences: Optional[MemberSizePreferences] = (
            result.scalar_one_or_none()
        )
        return member_size_preferences

    async def upsert_member_size_preferences(
        self,
        user_id: UUID,
        organization_id: UUID | str,
        data: dict,
    ) -> Tuple[Optional[MemberSizePreferences], Optional[str]]:
        """Create or update a member's size preferences."""
        try:
            # user_id is a client-supplied path param (Pitfall #14c) — validate
            # it before any read or write. Without this, a caller could create
            # a preferences row for another org's user under their own
            # organization_id, and since MemberSizePreferences.user_id is
            # globally unique, that poisoned row would then block the real
            # user's own organization from ever creating theirs.
            await assert_in_org(self.db, User, user_id, organization_id, label="User")
            prefs = await self.get_member_size_preferences(user_id, organization_id)
            if prefs:
                for key, value in data.items():
                    setattr(prefs, key, value)
            else:
                prefs = MemberSizePreferences(
                    user_id=str(user_id),
                    organization_id=str(organization_id),
                    **data,
                )
                self.db.add(prefs)
            await self.db.flush()
            await self.db.refresh(prefs)
            return prefs, None
        except Exception as e:
            logger.error(f"Error upserting member size preferences: {e}")
            return None, str(e)

    # ============================================
    # Impact Planner
    # ============================================

    # Maps a requested size_field to the MemberSizePreferences attributes that
    # compose the displayed/bucketed size value.
    _SIZE_FIELD_LABELS = {
        "shirt": "Shirt",
        "pant": "Pants",
        "jacket": "Jacket",
        "boot": "Boots",
        "glove": "Gloves",
        "hat": "Hat",
    }

    # Canonicalises common alpha-size spellings so member preferences and
    # on-hand item sizes match even when entered differently (e.g. "3XL" vs
    # "XXXL", "Medium" vs "M"). Keys/values are already lowercased/trimmed.
    _SIZE_ALIASES = {
        "2xs": "xxs",
        "xxs": "xxs",
        "xs": "xs",
        "extra small": "xs",
        "s": "s",
        "sm": "s",
        "small": "s",
        "m": "m",
        "med": "m",
        "medium": "m",
        "l": "l",
        "lg": "l",
        "large": "l",
        "xl": "xl",
        "1xl": "xl",
        "extra large": "xl",
        "xxl": "xxl",
        "2xl": "xxl",
        "xxxl": "xxxl",
        "3xl": "xxxl",
        "xxxxl": "xxxxl",
        "4xl": "xxxxl",
    }

    @classmethod
    def _normalize_size_key(cls, value: Optional[str]) -> str:
        """Normalize a size string into a key for matching demand to stock.

        Drops any parenthetical qualifier (e.g. boot width), collapses
        whitespace, lowercases, then maps common alpha-size aliases to a
        canonical form. Best-effort: matching is only as reliable as the
        consistency of the entered sizes.
        """
        if not value:
            return ""
        base = value.split("(")[0]
        key = " ".join(base.lower().split())
        return cls._SIZE_ALIASES.get(key, key)

    @staticmethod
    def _size_width(value: Optional[str]) -> str:
        """The bracketed part of a size ("10 (Wide)"), or "" when it has none."""
        _, bracket, rest = (value or "").partition("(")
        return " ".join(rest.partition(")")[0].lower().split()) if bracket else ""

    @classmethod
    def _item_stock_size_value(cls, item: InventoryItem) -> Optional[str]:
        """The size string to bucket an item's on-hand stock by.

        Prefers the structured ``standard_size`` (skipping the ``custom``
        sentinel, which signals the real value lives in free-text ``size``)
        and falls back to the free-text ``size`` field.
        """
        ss = item.standard_size
        if ss is not None:
            val = ss.value if hasattr(ss, "value") else ss
            if val and val != "custom":
                return str(val)
        size: Optional[str] = item.size
        return size

    # Conditions that mark a held item as no longer serviceable — a member
    # holding only these still needs a replacement.
    _WORN_CONDITION_VALUES = {"poor", "damaged", "out_of_service"}

    async def _get_related_holdings(
        self,
        organization_id: str,
        category_ids: Set[str],
        user_ids: List[str],
    ) -> Dict[str, List[Dict[str, Any]]]:
        """Active items each member holds in any of these categories.

        Returns ``{user_id: [{"name", "unserviceable"}, ...]}`` over both
        permanent assignments and pool issuances. An item is *unserviceable*
        when its condition is worn (poor/damaged/out-of-service) or it is past
        its NFPA retirement (expected retirement date reached, or retired by
        age).
        """
        holdings: Dict[str, List[Dict[str, Any]]] = {}
        if not (category_ids and user_ids):
            return holdings

        today = await resolve_org_today(self.db, organization_id)

        def _record(uid, name, condition, ret_date, retired_by_age):
            cond_val = condition.value if hasattr(condition, "value") else condition
            worn = cond_val in self._WORN_CONDITION_VALUES
            expired = bool(retired_by_age) or (
                ret_date is not None and ret_date <= today
            )
            holdings.setdefault(uid, []).append(
                {"name": name, "unserviceable": worn or expired}
            )

        for source_user, source_item in (
            (ItemAssignment.user_id, ItemAssignment.item_id),
            (ItemIssuance.user_id, ItemIssuance.item_id),
        ):
            is_assignment = source_user is ItemAssignment.user_id
            active_clause = (
                ItemAssignment.is_active.is_(True)
                if is_assignment
                else ItemIssuance.is_returned.is_(False)
            )
            org_clause = (
                ItemAssignment.organization_id == organization_id
                if is_assignment
                else ItemIssuance.organization_id == organization_id
            )
            rows = await self.db.execute(
                select(
                    source_user,
                    InventoryItem.name,
                    InventoryItem.condition,
                    NFPAItemCompliance.expected_retirement_date,
                    NFPAItemCompliance.is_retired_by_age,
                )
                .join(InventoryItem, source_item == InventoryItem.id)
                .outerjoin(
                    NFPAItemCompliance,
                    NFPAItemCompliance.item_id == InventoryItem.id,
                )
                .where(org_clause)
                .where(active_clause)
                .where(source_user.in_(user_ids))
                .where(InventoryItem.category_id.in_(category_ids))
            )
            for uid, name, condition, ret_date, retired_by_age in rows.all():
                _record(uid, name, condition, ret_date, retired_by_age)

        return holdings

    @staticmethod
    def _item_unit_cost(item: InventoryItem) -> Optional[float]:
        """Best estimate of an item's unit cost for budgeting.

        Prefers ``replacement_cost`` (what it costs to buy a new one today)
        and falls back to the original ``purchase_price``.
        """
        for attr in ("replacement_cost", "purchase_price"):
            val = getattr(item, attr, None)
            if val is not None:
                try:
                    return float(val)
                except (TypeError, ValueError):
                    continue
        return None

    async def _get_stock_and_cost_by_size(
        self, organization_id: str, category_id: str
    ) -> Tuple[Dict[str, int], Dict[str, float], Optional[float]]:
        """Return available stock and unit-cost estimates for a category.

        Returns ``(stock_by_size, unit_cost_by_size, avg_unit_cost)``:

        - ``stock_by_size``: units that can be issued now, keyed by normalized
          size (:meth:`_issuable_units`).
        - ``unit_cost_by_size``: mean unit cost of priced items at each size,
          used to estimate per-size purchase cost.
        - ``avg_unit_cost``: mean unit cost across the whole category, used as
          a fallback for sizes with no priced items (or unknown sizes).

        Retired items are ignored. Keys are normalized via
        :meth:`_normalize_size_key`.
        """
        items = (
            (
                await self.db.execute(
                    select(InventoryItem)
                    .where(InventoryItem.organization_id == organization_id)
                    .where(InventoryItem.category_id == category_id)
                    .where(InventoryItem.status != ItemStatus.RETIRED)
                )
            )
            .scalars()
            .all()
        )

        items = [item for item in items if item.active]
        issuable = await self._issuable_units(organization_id, items)

        stock: Dict[str, int] = {}
        cost_sums: Dict[str, float] = {}
        cost_counts: Dict[str, int] = {}
        all_cost_sum = 0.0
        all_cost_count = 0
        for item in items:
            key = self._normalize_size_key(self._item_stock_size_value(item))

            avail = issuable[item.id]
            if avail > 0:
                stock[key] = stock.get(key, 0) + avail

            unit_cost = self._item_unit_cost(item)
            if unit_cost is not None:
                cost_sums[key] = cost_sums.get(key, 0.0) + unit_cost
                cost_counts[key] = cost_counts.get(key, 0) + 1
                all_cost_sum += unit_cost
                all_cost_count += 1

        unit_cost_by_size = {
            key: round(cost_sums[key] / cost_counts[key], 2) for key in cost_sums
        }
        avg_unit_cost = (
            round(all_cost_sum / all_cost_count, 2) if all_cost_count else None
        )
        return stock, unit_cost_by_size, avg_unit_cost

    #: Reorders whose units are still expected.
    _OPEN_REORDER_STATUSES = (
        ReorderStatus.PENDING,
        ReorderStatus.APPROVED,
        ReorderStatus.ORDERED,
        ReorderStatus.PARTIALLY_RECEIVED,
    )

    async def _get_on_order_by_size(
        self, organization_id: str, category_id: str
    ) -> Dict[str, Dict[str, int]]:
        """Units still to arrive on open reorders for a category, by size.

        Each size holds its units by qualifier, the part in brackets, which is
        a boot's width; units that name none are under "". A reorder counts
        for the category of the item it is for, because that is the item the
        delivery is added to; its own category counts only when it has no item.

        A reorder has no size of its own. One raised against an item takes
        that item's size; one raised from a plan carries the size after the
        last dash of its name, which is how ``create_reorder_from_plan`` names
        it. An order whose size cannot be told matches no size here.
        """
        rows = await self.db.execute(
            select(ReorderRequest, InventoryItem)
            .outerjoin(
                InventoryItem,
                and_(
                    InventoryItem.id == ReorderRequest.item_id,
                    InventoryItem.organization_id == organization_id,
                ),
            )
            .where(
                ReorderRequest.organization_id == organization_id,
                ReorderRequest.status.in_(self._OPEN_REORDER_STATUSES),
                or_(
                    InventoryItem.category_id == category_id,
                    and_(
                        InventoryItem.id.is_(None),
                        ReorderRequest.category_id == category_id,
                    ),
                ),
            )
        )
        on_order: Dict[str, Dict[str, int]] = {}
        for reorder, item in rows.all():
            outstanding = (reorder.quantity_requested or 0) - (
                reorder.quantity_received or 0
            )
            if outstanding <= 0:
                continue
            if item is not None:
                size = self._item_stock_size_value(item)
            else:
                _, dash, suffix = (reorder.item_name or "").rpartition(" — ")
                size = suffix if dash else None
            key = self._normalize_size_key(size)
            if key:
                units = on_order.setdefault(key, {})
                qualifier = self._size_width(size)
                units[qualifier] = units.get(qualifier, 0) + outstanding
        return on_order

    async def _get_available_pool_items_by_size(
        self, organization_id: str, category_id: str
    ) -> Dict[str, List[Dict[str, Any]]]:
        """Available pool items in a category, grouped by normalized size.

        Returns ``{size_key: [{"item_id", "name", "remaining"}, ...]}`` for
        pool-tracked items with unissued stock — the candidates a bulk issue
        draws from. Only pool items are returned; individually-tracked items
        are assigned through a different flow.
        """
        items = (
            (
                await self.db.execute(
                    select(InventoryItem)
                    .where(InventoryItem.organization_id == organization_id)
                    .where(InventoryItem.category_id == category_id)
                    .where(InventoryItem.status != ItemStatus.RETIRED)
                    .where(InventoryItem.tracking_type == TrackingType.POOL)
                )
            )
            .scalars()
            .all()
        )

        issuable = await self._issuable_units(organization_id, items)

        by_size: Dict[str, List[Dict[str, Any]]] = {}
        for item in items:
            avail = issuable[item.id]
            if avail <= 0:
                continue
            key = self._normalize_size_key(self._item_stock_size_value(item))
            by_size.setdefault(key, []).append(
                {"item_id": item.id, "name": item.name, "remaining": avail}
            )
        return by_size

    @staticmethod
    def _member_fit(prefs: Optional[MemberSizePreferences]) -> Optional[str]:
        """The cut a member wears, or None when they have not said.

        Reads ``garment_fit``. The deprecated ``shirt_style`` is consulted as a
        fallback only when it happens to hold a fit value: the backfill moved
        those across, but an installation whose column arrived through startup's
        schema repair never ran it (CLAUDE.md pitfall #26), and a member's
        recorded answer should not go quiet because of how a column was created.
        """
        if prefs is None:
            return None
        if prefs.garment_fit in FIT_VALUES:
            return str(prefs.garment_fit)
        if prefs.shirt_style in FIT_VALUES:
            return str(prefs.shirt_style)
        return None

    @staticmethod
    def _format_needed_size(
        prefs: Optional[MemberSizePreferences], size_field: Optional[str]
    ) -> Optional[str]:
        """Render a member's stored size for *size_field* as a display string.

        Returns ``None`` when no size is on file so callers can bucket those
        members separately (they must be measured before purchasing).
        """
        if prefs is None or not size_field:
            return None
        if size_field == "shirt":
            return prefs.shirt_size or None
        if size_field == "jacket":
            return prefs.jacket_size or None
        if size_field == "glove":
            return prefs.glove_size or None
        if size_field == "hat":
            return prefs.hat_size or None
        if size_field == "boot":
            if not prefs.boot_size:
                return None
            if prefs.boot_width:
                return f"{prefs.boot_size} ({prefs.boot_width})"
            return str(prefs.boot_size)
        if size_field == "pant":
            waist = prefs.pant_waist
            inseam = prefs.pant_inseam
            if waist and inseam:
                return f"{waist} x {inseam}"
            return waist or inseam or None
        return None

    async def _get_over_allowance_uids(
        self, organization_id: str, category_id: str, user_ids: List[str]
    ) -> set:
        """User IDs who are at/over their issuance allowance for a category.

        Issuing one more unit would exceed the member's per-category cap. The
        applicable allowance is the role-specific one matching the member's
        highest-priority position, else the org-wide one. This mirrors actual
        issuance enforcement. Computed in batch (a query per distinct
        allowance) to avoid per-member round-trips.
        """
        if not (category_id and user_ids):
            return set()

        allowances = (
            (
                await self.db.execute(
                    select(IssuanceAllowance)
                    .where(IssuanceAllowance.organization_id == organization_id)
                    .where(IssuanceAllowance.category_id == category_id)
                    .where(IssuanceAllowance.is_active.is_(True))
                )
            )
            .scalars()
            .all()
        )
        if not allowances:
            return set()

        primary_positions = await self._primary_position_ids(organization_id, user_ids)

        role_allowances = {a.role_id: a for a in allowances if a.role_id}
        org_wide = next((a for a in allowances if not a.role_id), None)

        def _pick(uid):
            position_id = primary_positions.get(uid)
            role_allowance = role_allowances.get(position_id) if position_id else None
            if role_allowance is not None:
                return role_allowance
            return org_wide

        chosen = {uid: _pick(uid) for uid in user_ids}

        # Pool item ids in the category (issuances are tracked against items).
        item_ids = [
            r[0]
            for r in (
                await self.db.execute(
                    select(InventoryItem.id).where(
                        InventoryItem.organization_id == organization_id,
                        InventoryItem.category_id == category_id,
                        InventoryItem.tracking_type == TrackingType.POOL,
                    )
                )
            ).all()
        ]

        # Batch issued-this-period counts, grouped by the chosen allowance
        # (period differs per allowance).
        issued: Dict[str, int] = {}
        if item_ids:
            groups: Dict[str, List[str]] = {}
            for uid, allowance in chosen.items():
                if allowance is not None:
                    groups.setdefault(allowance.id, []).append(uid)
            by_id = {a.id: a for a in allowances}
            for aid, uids in groups.items():
                allowance = by_id[aid]
                q = (
                    select(
                        ItemIssuance.user_id,
                        func.coalesce(func.sum(ItemIssuance.quantity_issued), 0),
                    )
                    .where(ItemIssuance.organization_id == organization_id)
                    .where(ItemIssuance.user_id.in_(uids))
                    .where(ItemIssuance.item_id.in_(item_ids))
                    .where(ItemIssuance.is_returned.is_(False))
                    .group_by(ItemIssuance.user_id)
                )
                if allowance.period_type == "annual":
                    q = q.where(
                        ItemIssuance.issued_at
                        >= await self._allowance_year_start(organization_id)
                    )
                for uid, cnt in (await self.db.execute(q)).all():
                    issued[uid] = int(cnt or 0)

        over = set()
        for uid in user_ids:
            allowance = chosen.get(uid)
            if allowance is None:
                continue
            if issued.get(uid, 0) >= allowance.max_quantity:
                over.add(uid)
        return over

    async def analyze_impact(
        self,
        organization_id,
        filters: Dict[str, Any],
        include_contact: bool = False,
        contact_visibility: Optional[Dict[str, bool]] = None,
    ) -> Dict[str, Any]:
        """Analyze how many members a prospective new issue would impact.

        Filters the member roster by the supplied criteria, then annotates
        each member with the size they need (when *size_field* is given) and
        whether they already hold a comparable item (when
        *related_category_id* is given). Returns the per-member list plus
        aggregate counts and a per-size breakdown for purchase planning.

        Contact fields honour the organization's contact-visibility settings:
        *contact_visibility* is a ``{"show_email", "show_phone",
        "show_mobile"}`` dict (as resolved from org settings). When it is not
        supplied, *include_contact* is used as a blanket on/off for all three
        fields (kept for internal callers/tests).
        """
        org_id = str(organization_id)
        if contact_visibility is None:
            contact_visibility = {
                "show_email": include_contact,
                "show_phone": include_contact,
                "show_mobile": include_contact,
            }

        statuses = filters.get("statuses")
        membership_types = filters.get("membership_types")
        ranks = filters.get("ranks")
        stations = filters.get("stations")
        position_ids = filters.get("position_ids")
        related_category_id = filters.get("related_category_id")
        size_field = filters.get("size_field")
        stock_category_id = filters.get("stock_category_id")
        replacement_aware = bool(filters.get("replacement_aware"))
        allowance_aware = bool(filters.get("allowance_aware"))

        related_category_id = str(related_category_id) if related_category_id else None
        stock_category_id = str(stock_category_id) if stock_category_id else None

        query = (
            select(User)
            .where(User.organization_id == org_id)
            .where(User.deleted_at.is_(None))
        )

        # Default to the active roster — planning a new issue targets members
        # currently in service unless the caller explicitly broadens the scope.
        if statuses:
            query = query.where(User.status.in_(statuses))
        else:
            query = query.where(User.status.in_(ACTIVE_ACCOUNT_STATUSES))

        if membership_types:
            of_type: ColumnElement[bool] = User.membership_type.in_(membership_types)
            if MemberStatus.LIFE in membership_types:
                # A life member of any class: the type says "administrative"
                # for an administrative one (see membership_words).
                of_type = or_(of_type, User.member_status == MemberStatus.LIFE)
            query = query.where(of_type)
        if ranks:
            query = query.where(User.rank.in_(ranks))
        if stations:
            query = query.where(User.station.in_(stations))
        if position_ids:
            pos_ids = [str(pid) for pid in position_ids]
            query = query.where(
                exists().where(Position.id.in_(pos_ids), member_holds_position())
            )

        query = query.order_by(User.last_name, User.first_name)
        users = (await self.db.execute(query)).scalars().all()
        user_ids = [u.id for u in users]

        # Size preferences for the matched members (one-to-one per member).
        size_map: Dict[str, MemberSizePreferences] = {}
        if size_field and user_ids:
            prefs_rows = (
                (
                    await self.db.execute(
                        select(MemberSizePreferences).where(
                            MemberSizePreferences.user_id.in_(user_ids)
                        )
                    )
                )
                .scalars()
                .all()
            )
            size_map = {p.user_id: p for p in prefs_rows}

        # Members who already hold an active item in the related category —
        # via permanent assignment or pool issuance. Each held item's condition
        # and NFPA retirement are captured so that, when replacement_aware is
        # set, worn-out or expired gear counts as "needs replacement" rather
        # than excluding the member from the purchase counts.
        #
        # The category being issued counts as well as the related one. Counting
        # only the related category made a second bulk issue hand every member
        # another unit of what the first had just given them (INV2-28).
        related_map = await self._get_related_holdings(
            org_id,
            {c for c in (related_category_id, stock_category_id) if c},
            user_ids,
        )

        # Members at/over their issuance allowance for the category being
        # issued (the stock category), so the plan can warn before a bulk issue
        # would skip them.
        over_allowance_uids = set()
        if allowance_aware and stock_category_id:
            over_allowance_uids = await self._get_over_allowance_uids(
                org_id, stock_category_id, user_ids
            )

        members: List[Dict[str, Any]] = []
        size_buckets: Dict[str, Dict[str, int]] = {}
        with_related = 0
        missing_sizes = 0
        needing_replacement = 0
        over_allowance_count = 0

        for u in users:
            holdings = related_map.get(u.id, [])
            names = [h["name"] for h in holdings if h["name"]]
            has_any = bool(holdings)
            serviceable = sum(1 for h in holdings if not h["unserviceable"])

            if replacement_aware:
                # "Already covered" means they hold a serviceable item; a member
                # whose only items are worn/expired still needs a replacement.
                has_related = serviceable > 0
                needs_replacement = has_any and serviceable == 0
            else:
                has_related = has_any
                needs_replacement = False

            if has_related:
                with_related += 1
            if needs_replacement:
                needing_replacement += 1

            needed_size = self._format_needed_size(size_map.get(u.id), size_field)
            has_size = needed_size is not None
            if size_field and not has_related and not has_size:
                missing_sizes += 1

            # Only members who'd actually be issued (need the item) are flagged.
            over_allowance = (not has_related) and (u.id in over_allowance_uids)
            if over_allowance:
                over_allowance_count += 1

            # The org setting is the ceiling; within it the member's own
            # profile-visibility choice decides. Without this the planner was
            # a way round a preference the directory and profile honour.
            member_choice = resolve_profile_visibility(u)
            show_email = contact_visibility.get("show_email") and member_choice.email
            show_phone = contact_visibility.get("show_phone") and member_choice.phone
            show_mobile = contact_visibility.get("show_mobile") and member_choice.mobile

            members.append(
                {
                    "user_id": u.id,
                    "full_name": u.full_name or None,
                    "membership_number": u.membership_number,
                    "rank": u.rank,
                    "station": u.station,
                    "status": getattr(u.status, "value", u.status),
                    "membership_type": u.membership_type,
                    "email": u.email if show_email else None,
                    "phone": (
                        u.phone
                        if show_phone and u.phone
                        else (u.mobile if show_mobile and u.mobile else None)
                    ),
                    "needed_size": needed_size,
                    "has_size_on_file": has_size,
                    "has_related_item": has_related,
                    "needs_replacement": needs_replacement,
                    "over_allowance": over_allowance,
                    "related_item_names": names,
                }
            )

            if size_field:
                bucket_key = needed_size or "Unknown"
                bucket = size_buckets.setdefault(bucket_key, {"total": 0, "needing": 0})
                bucket["total"] += 1
                if not has_related:
                    bucket["needing"] += 1

        # Net per-size demand against currently available stock so the
        # breakdown shows the real purchase quantity (need − on-hand − on
        # order), and estimate the purchase cost from the stock category's item prices.
        # Members with no size on file ("Unknown") can't be matched to stock,
        # so their full demand carries to the shortfall.
        stock_checked = bool(stock_category_id and size_field)
        stock_map: Dict[str, int] = {}
        unit_cost_map: Dict[str, float] = {}
        on_order_map: Dict[str, Dict[str, int]] = {}
        avg_unit_cost: Optional[float] = None
        if stock_checked and stock_category_id:
            (
                stock_map,
                unit_cost_map,
                avg_unit_cost,
            ) = await self._get_stock_and_cost_by_size(org_id, stock_category_id)
            on_order_map = await self._get_on_order_by_size(org_id, stock_category_id)
        cost_estimated = stock_checked and avg_unit_cost is not None

        # Sort the breakdown so "Unknown" (members lacking a size) sorts last
        # and the rest are alphabetical for a stable, readable table.
        size_breakdown = []
        total_to_purchase = 0
        total_cost = 0.0
        for key, vals in sorted(
            size_buckets.items(), key=lambda kv: (kv[0] == "Unknown", kv[0])
        ):
            entry = {"size": key, "total": vals["total"], "needing": vals["needing"]}
            if stock_checked:
                norm_key = self._normalize_size_key(key)
                on_hand = on_order = 0
                if key != "Unknown":
                    # Two rows can share stock: a boot size in two widths, or
                    # "M" and "Medium". What one row takes is gone for the
                    # next, or one pair would cover two members.
                    arriving = on_order_map.get(norm_key, {})
                    width = self._size_width(key)
                    on_hand = stock_map.get(norm_key, 0)
                    of_width = arriving.get(width, 0) if width else 0
                    on_order = of_width + arriving.get("", 0)
                    from_stock = min(vals["needing"], on_hand)
                    stock_map[norm_key] = on_hand - from_stock
                    from_order = min(vals["needing"] - from_stock, on_order)
                    from_width = min(from_order, of_width)
                    if width:
                        arriving[width] = of_width - from_width
                    arriving[""] = arriving.get("", 0) - (from_order - from_width)
                shortfall = max(0, vals["needing"] - on_hand - on_order)
                entry["on_hand"] = on_hand
                entry["on_order"] = on_order
                entry["shortfall"] = shortfall
                total_to_purchase += shortfall
                if cost_estimated:
                    unit_cost = unit_cost_map.get(norm_key, avg_unit_cost)
                    entry["unit_cost"] = unit_cost
                    line_cost = (
                        round(unit_cost * shortfall, 2)
                        if unit_cost is not None
                        else None
                    )
                    entry["estimated_cost"] = line_cost
                    if line_cost:
                        total_cost += line_cost
            size_breakdown.append(entry)

        total = len(members)
        return {
            "total_members": total,
            "members_with_related_item": with_related,
            "members_needing_item": total - with_related,
            "members_needing_replacement": needing_replacement,
            "members_missing_sizes": missing_sizes,
            "members_over_allowance": over_allowance_count,
            "replacement_aware": replacement_aware,
            "allowance_aware": allowance_aware,
            "size_field": size_field,
            "size_breakdown": size_breakdown,
            "stock_checked": stock_checked,
            "total_to_purchase": total_to_purchase if stock_checked else None,
            "cost_estimated": cost_estimated,
            "estimated_total_cost": round(total_cost, 2) if cost_estimated else None,
            "members": members,
        }

    async def create_reorder_from_plan(
        self,
        organization_id,
        filters: Dict[str, Any],
        reorder_meta: Dict[str, Any],
        requested_by: str,
    ) -> Dict[str, Any]:
        """Create reorder requests from an impact plan's per-size shortfall.

        Re-runs the analysis server-side (so quantities can't be tampered with
        or go stale) and creates one PENDING reorder per size with a positive
        shortfall, all scoped to the plan's stock category. Sizes with unknown
        member sizes can't be ordered and are reported back, not created.
        """
        org_id = str(organization_id)

        analysis = await self.analyze_impact(org_id, filters, include_contact=False)
        if not analysis["stock_checked"]:
            raise ValueError(
                "Select a size field and a stock category before "
                "generating reorder requests."
            )

        stock_category_id = str(filters.get("stock_category_id"))
        category = await self.db.scalar(
            select(InventoryCategory)
            .where(InventoryCategory.id == stock_category_id)
            .where(InventoryCategory.organization_id == org_id)
        )
        # INV-4 (XC-1): fail closed on a foreign/missing stock category rather
        # than stamping the client id onto the generated reorders as a dangling
        # FK. A legitimate in-org category always resolves here.
        if category is None:
            raise ValueError("Stock category not found")
        base_name = category.name
        size_label = self._SIZE_FIELD_LABELS.get(filters.get("size_field") or "", "")

        vendor = reorder_meta.get("vendor")
        vendor_id = reorder_meta.get("vendor_id")
        # XC-1: the vendor id comes from the client, so it must be in-org before
        # it is stamped onto every generated reorder.
        await assert_in_org(
            self.db,
            InventoryVendor,
            vendor_id,
            organization_id,
            allow_none=True,
            label="vendor",
        )
        urgency = reorder_meta.get("urgency") or "normal"
        extra_notes = reorder_meta.get("notes")

        created: List[Tuple[ReorderRequest, str]] = []
        total_qty = 0
        skipped_unknown = 0

        for entry in analysis["size_breakdown"]:
            if entry["size"] == "Unknown":
                skipped_unknown += entry.get("needing", 0)
                continue
            shortfall = entry.get("shortfall") or 0
            if shortfall <= 0:
                continue

            note = (
                f"Generated from impact plan ({size_label} {entry['size']}): "
                f"{entry['needing']} needed, {entry.get('on_hand', 0)} on hand, "
                f"{entry.get('on_order', 0)} on order."
            )
            if extra_notes:
                note = f"{note} {extra_notes}"

            reorder = ReorderRequest(
                organization_id=org_id,
                category_id=stock_category_id,
                item_name=f"{base_name} — {entry['size']}"[:255],
                quantity_requested=shortfall,
                vendor=vendor,
                vendor_id=str(vendor_id) if vendor_id else None,
                # Carry the plan's per-size cost estimate onto the PO so the
                # reorder is pre-priced when it lands in the reorder queue.
                estimated_unit_cost=entry.get("unit_cost"),
                urgency=urgency,
                notes=note,
                requested_by=requested_by,
            )
            self.db.add(reorder)
            created.append((reorder, entry["size"]))
            total_qty += shortfall

        await self.db.flush()
        for reorder, _ in created:
            await self.db.refresh(reorder)

        return {
            "created_count": len(created),
            "total_quantity": total_qty,
            "skipped_unknown_size": skipped_unknown,
            "reorder_requests": [
                {
                    "id": reorder.id,
                    "item_name": reorder.item_name,
                    "size": size,
                    "quantity_requested": reorder.quantity_requested,
                }
                for reorder, size in created
            ],
        }

    async def bulk_issue_from_plan(
        self,
        organization_id,
        filters: Dict[str, Any],
        issued_by: str,
        reason: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Issue on-hand pool stock to the members a plan says still need it.

        Re-runs the analysis, then for each member who needs the item (and,
        when replacement-aware, those whose gear is worn/expired) issues one
        unit of a matching-size pool item from the stock category. Members are
        skipped — with a reason — when they have no size on file, no matching
        stock remains, or issuance is blocked (e.g. allowance). Stock is drawn
        down across members so the same units aren't issued twice.
        """
        org_id = str(organization_id)
        size_field = filters.get("size_field")
        stock_category_id = filters.get("stock_category_id")
        if not (size_field and stock_category_id):
            raise ValueError(
                "Select a size field and a stock category before bulk issuing."
            )
        stock_category_id = str(stock_category_id)

        analysis = await self.analyze_impact(org_id, filters, include_contact=False)
        pool_by_size = await self._get_available_pool_items_by_size(
            org_id, stock_category_id
        )

        issued: List[Dict[str, Any]] = []
        skipped: List[Dict[str, Any]] = []

        for member in analysis["members"]:
            if member["has_related_item"]:
                continue  # already covered — not a target

            name = member.get("full_name")
            size = member.get("needed_size")
            if not size:
                skipped.append(
                    {
                        "user_id": member["user_id"],
                        "name": name,
                        "reason": "No size on file",
                    }
                )
                continue

            candidates = pool_by_size.get(self._normalize_size_key(size), [])
            chosen = next((c for c in candidates if c["remaining"] > 0), None)
            if chosen is None:
                skipped.append(
                    {
                        "user_id": member["user_id"],
                        "name": name,
                        "reason": f"No {size} stock available",
                    }
                )
                continue

            issuance, error = await self.issue_from_pool(
                item_id=chosen["item_id"],
                user_id=member["user_id"],
                organization_id=org_id,
                issued_by=issued_by,
                quantity=1,
                reason=reason or "Bulk issue from impact plan",
            )
            if error:
                skipped.append(
                    {"user_id": member["user_id"], "name": name, "reason": error}
                )
                continue

            chosen["remaining"] -= 1
            issued.append(
                {
                    "user_id": member["user_id"],
                    "name": name,
                    "item_name": chosen["name"],
                    "size": size,
                }
            )

        return {
            "issued_count": len(issued),
            "skipped_count": len(skipped),
            "issued": issued,
            "skipped": skipped,
        }

    async def list_impact_plans(self, organization_id) -> List[InventoryImpactPlan]:
        """List the organization's saved impact-planner scenarios."""
        rows = await self.db.execute(
            select(InventoryImpactPlan)
            .where(InventoryImpactPlan.organization_id == str(organization_id))
            .order_by(InventoryImpactPlan.name)
        )
        return list(rows.scalars().all())

    async def get_impact_plan(
        self, plan_id, organization_id
    ) -> Optional[InventoryImpactPlan]:
        """Fetch a single saved plan scoped to the organization."""
        plan: Optional[InventoryImpactPlan] = await self.db.scalar(
            select(InventoryImpactPlan)
            .where(InventoryImpactPlan.id == str(plan_id))
            .where(InventoryImpactPlan.organization_id == str(organization_id))
        )
        return plan

    async def create_impact_plan(
        self, organization_id, data: Dict[str, Any], created_by: str
    ) -> InventoryImpactPlan:
        """Create a saved impact-planner scenario."""
        plan = InventoryImpactPlan(
            organization_id=str(organization_id),
            name=data["name"],
            description=data.get("description"),
            filters=data.get("filters") or {},
            created_by=created_by,
        )
        self.db.add(plan)
        await self.db.flush()
        await self.db.refresh(plan)
        return plan

    async def update_impact_plan(
        self, plan_id, organization_id, data: Dict[str, Any]
    ) -> Tuple[Optional[InventoryImpactPlan], Optional[str]]:
        """Update a saved plan's name, description, or filters."""
        plan = await self.get_impact_plan(plan_id, organization_id)
        if not plan:
            return None, "Impact plan not found"
        # INV2-46: an explicit null clears (pitfall #1); a null name or filters
        # is refused as a ValueError rather than dropped.
        apply_updates(
            plan,
            {k: v for k, v in data.items() if k in ("name", "description", "filters")},
        )
        await self.db.flush()
        await self.db.refresh(plan)
        return plan, None

    async def delete_impact_plan(self, plan_id, organization_id) -> bool:
        """Delete a saved plan; returns False when not found."""
        plan = await self.get_impact_plan(plan_id, organization_id)
        if not plan:
            return False
        await self.db.delete(plan)
        await self.db.flush()
        return True

    _SIZE_REQUEST_REPEAT_DAYS = 7

    async def request_member_sizes(
        self, organization_id, filters: Dict[str, Any]
    ) -> Dict[str, Any]:
        """Notify members who need the item but have no size on file.

        Writes a bell entry asking each such member to add their equipment
        sizes (self-service), so the next run of the plan can size and cost
        them; the caller sends the email once this is committed. A member asked
        in the last ``_SIZE_REQUEST_REPEAT_DAYS`` days is not asked again, so
        running the plan twice does not repeat the message. Requires a size
        field to know which size is missing.
        """
        org_id = str(organization_id)
        size_field = filters.get("size_field")
        if not size_field:
            raise ValueError("Select a size field to identify members missing sizes.")

        analysis = await self.analyze_impact(org_id, filters)
        size_label = self._SIZE_FIELD_LABELS.get(size_field, "equipment")
        subject = f"{size_label} size needed"
        message = (
            f"Your {size_label.lower()} size isn't on file. Please add your "
            "equipment sizes so the quartermaster can issue your gear."
        )

        missing = [
            member
            for member in analysis["members"]
            if not member["has_related_item"] and not member["has_size_on_file"]
        ]
        asked_since = datetime.now(timezone.utc) - timedelta(
            days=self._SIZE_REQUEST_REPEAT_DAYS
        )
        asked = await self.db.execute(
            select(NotificationLog.recipient_id).where(
                NotificationLog.organization_id == org_id,
                NotificationLog.category == "inventory",
                NotificationLog.subject == subject,
                NotificationLog.sent_at >= asked_since,
            )
        )
        already_asked = {str(i) for i in asked.scalars().all()}

        notified: List[Dict[str, Any]] = []
        for member in missing:
            if str(member["user_id"]) in already_asked:
                continue
            self.db.add(
                NotificationLog(
                    organization_id=org_id,
                    recipient_id=str(member["user_id"]),
                    channel="in_app",
                    category="inventory",
                    subject=subject,
                    message=message,
                    action_url="/inventory/my-equipment",
                    delivered=True,
                )
            )
            notified.append(
                {"user_id": member["user_id"], "name": member.get("full_name")}
            )

        await self.db.flush()
        return {
            "notified_count": len(notified),
            "already_asked_count": len(missing) - len(notified),
            "members": notified,
            "subject": subject,
            "message": message,
        }

    async def generate_impact_plan_pdf(
        self,
        organization_id,
        filters: Dict[str, Any],
        contact_visibility: Optional[Dict[str, bool]] = None,
        report_number: Optional[str] = None,
    ) -> BytesIO:
        """Render the impact-plan analysis to a print-ready PDF.

        Runs the analysis, resolves organization and category names for the
        report header, then delegates layout to ``render_impact_plan_pdf``.
        Contact columns honour *contact_visibility* (org settings).
        """
        org_id = str(organization_id)
        data = await self.analyze_impact(
            org_id, filters, contact_visibility=contact_visibility
        )
        show_contact = bool(contact_visibility and any(contact_visibility.values()))

        org = await self.db.scalar(
            select(Organization).where(Organization.id == org_id)
        )
        org_name = org.name if org else ""

        async def _cat_name(cat_id) -> Optional[str]:
            if not cat_id:
                return None
            cat = await self.db.scalar(
                select(InventoryCategory)
                .where(InventoryCategory.id == str(cat_id))
                .where(InventoryCategory.organization_id == org_id)
            )
            return cat.name if cat else None

        related_name = await _cat_name(filters.get("related_category_id"))
        stock_name = await _cat_name(filters.get("stock_category_id"))

        parameters: List[str] = []
        size_field = filters.get("size_field")
        if size_field:
            parameters.append(
                f"Size: {self._SIZE_FIELD_LABELS.get(size_field, size_field)}"
            )
        if related_name:
            parameters.append(f"Existing item: {related_name}")
            if filters.get("replacement_aware"):
                parameters.append("Replacement-aware")
        if stock_name:
            parameters.append(f"Stock source: {stock_name}")

        meta = {
            "org_name": org_name,
            "logo": org.logo if org else None,
            "identity": department_identity(org) or None,
            "report_number": report_number,
            # Printed on the plan, so it reads in the department's zone.
            "generated_at": datetime.now(timezone.utc).astimezone(
                scheduling_timezone(org)
            ),
            "parameters": parameters,
            "show_size": bool(size_field),
            "show_existing": bool(
                filters.get("related_category_id") or filters.get("stock_category_id")
            ),
            "show_contact": show_contact,
        }
        return render_impact_plan_pdf(data, meta)

    async def get_impact_planner_options(self, organization_id) -> Dict[str, Any]:
        """Return the selectable filter options for the impact planner.

        Centralises the distinct ranks, stations, positions, and categories
        that exist for the organization so the planner UI can populate its
        filters from a single request.
        """
        org_id = str(organization_id)

        def _humanize(value: str) -> str:
            return value.replace("_", " ").title()

        statuses = [{"value": s.value, "label": _humanize(s.value)} for s in UserStatus]
        membership_types = [
            {"value": m.value, "label": _humanize(m.value)} for m in MembershipType
        ]

        # Ranks: prefer the org's configured operational ranks (code →
        # display name), with a retired one offered only while a member still
        # holds it; fall back to any free-text rank values still in use.
        rank_rows = (
            (
                await self.db.execute(
                    select(OperationalRank)
                    .where(OperationalRank.organization_id == org_id)
                    .order_by(OperationalRank.sort_order, OperationalRank.display_name)
                )
            )
            .scalars()
            .all()
        )
        distinct_ranks = (
            (
                await self.db.execute(
                    select(User.rank)
                    .where(User.organization_id == org_id)
                    .where(User.deleted_at.is_(None))
                    .where(User.rank.isnot(None))
                    .distinct()
                )
            )
            .scalars()
            .all()
        )
        ranks = [
            {"value": r.rank_code, "label": r.display_name or _humanize(r.rank_code)}
            for r in rank_rows
            if r.is_active or r.rank_code in distinct_ranks
        ]
        known_rank_codes = {r["value"] for r in ranks}
        for code in distinct_ranks:
            if code and code not in known_rank_codes:
                ranks.append({"value": code, "label": _humanize(code)})
                known_rank_codes.add(code)

        stations = [
            s
            for s in (
                await self.db.execute(
                    select(User.station)
                    .where(User.organization_id == org_id)
                    .where(User.deleted_at.is_(None))
                    .where(User.station.isnot(None))
                    .distinct()
                    .order_by(User.station)
                )
            )
            .scalars()
            .all()
            if s
        ]

        position_rows = (
            (
                await self.db.execute(
                    select(Position)
                    .where(Position.organization_id == org_id)
                    .order_by(Position.name)
                )
            )
            .scalars()
            .all()
        )
        positions = [{"id": p.id, "name": p.name} for p in position_rows]

        category_rows = (
            (
                await self.db.execute(
                    select(InventoryCategory)
                    .where(InventoryCategory.organization_id == org_id)
                    .where(InventoryCategory.active.is_(True))
                    .order_by(InventoryCategory.name)
                )
            )
            .scalars()
            .all()
        )
        categories = [
            {
                "id": c.id,
                "name": c.name,
                "item_type": (
                    c.item_type.value if hasattr(c.item_type, "value") else c.item_type
                ),
            }
            for c in category_rows
        ]

        size_fields = [
            {"value": key, "label": label}
            for key, label in self._SIZE_FIELD_LABELS.items()
        ]

        return {
            "statuses": statuses,
            "membership_types": membership_types,
            "ranks": ranks,
            "stations": stations,
            "positions": positions,
            "categories": categories,
            "size_fields": size_fields,
        }

    # ============================================
    # Guided Setup
    # ============================================

    async def get_setup_status(self, organization_id: UUID | str) -> Dict[str, Any]:
        """Counts of the records the guided setup workflow walks through.

        Each count is what the corresponding step of the workflow produces, in
        the order an item needs them: a room holds storage areas, a storage
        area holds items, and a category decides which fields an item has.
        Retired items are excluded so a department that retired its way back to
        an empty catalog is offered the workflow again.
        """
        org_id = str(organization_id)

        rooms = await self.db.scalar(
            select(func.count())
            .select_from(Location)
            .where(
                Location.organization_id == org_id,
                Location.is_active.is_(True),
            )
        )
        storage_areas = await self.db.scalar(
            select(func.count())
            .select_from(StorageArea)
            .where(
                StorageArea.organization_id == org_id,
                StorageArea.is_active.is_(True),
            )
        )
        categories = await self.db.scalar(
            select(func.count())
            .select_from(InventoryCategory)
            .where(
                InventoryCategory.organization_id == org_id,
                InventoryCategory.active.is_(True),
                # Medical stock is set up on its own page, not by this workflow.
                InventoryCategory.item_type.notin_(MEDICAL_ITEM_TYPES),
            )
        )
        items = await self.db.scalar(
            select(func.count())
            .select_from(InventoryItem)
            .where(
                InventoryItem.organization_id == org_id,
                InventoryItem.active.is_(True),
                InventoryItem.status != ItemStatus.RETIRED,
                self._outside_domains(org_id, MEDICAL_ITEM_TYPES),
            )
        )

        counts = {
            "rooms": rooms or 0,
            "storage_areas": storage_areas or 0,
            "categories": categories or 0,
            "items": items or 0,
        }
        return {**counts, "is_complete": all(value > 0 for value in counts.values())}

    async def _taken_category_names(
        self, organization_id: UUID | str, *, for_update: bool = False
    ) -> set[str]:
        """Case-folded names of the org's *active* categories.

        Active only: `delete_category` deactivates rather than deleting, so
        matching every row would let one retired "Turnout Gear" mark the preset
        as already-added forever — shown as done in the workflow, absent from
        the category list beside it, and impossible to re-create from here.

        ``for_update`` makes it a locking read, for a caller that inserts on
        the answer while holding the category-name lock (Pitfall #27).
        """
        query = select(InventoryCategory.name).where(
            InventoryCategory.organization_id == str(organization_id),
            InventoryCategory.active.is_(True),
        )
        if for_update:
            query = query.with_for_update()
        existing = await self.db.execute(query)
        return {name.strip().lower() for name in existing.scalars().all() if name}

    async def get_category_presets(
        self, organization_id: UUID | str
    ) -> List[Dict[str, Any]]:
        """Starter categories, each flagged with whether the org already has it.

        The flag is matched on case-insensitive name rather than on a stored
        key: a department that already typed "Turnout Gear" by hand should not
        be offered a second one, and presets carry no identity of their own
        once created.
        """
        taken = await self._taken_category_names(organization_id)

        return [
            {
                **preset,
                "item_type": preset["item_type"].value,
                "exists": preset["name"].strip().lower() in taken,
            }
            for preset in CATEGORY_PRESETS
        ]

    async def apply_category_presets(
        self, organization_id: UUID | str, keys: List[str], created_by: UUID | str
    ) -> Tuple[List[InventoryCategory], List[str], Optional[str]]:
        """Create the named starter categories, skipping ones already present.

        Returns ``(created, skipped_names, error)``. Skipping rather than
        failing keeps the workflow re-runnable: a quartermaster who applies a
        second batch later gets only what is missing, and a double-submitted
        form does not duplicate the catalog.
        """
        requested = [key for key in dict.fromkeys(keys) if key]
        by_key = {preset["key"]: preset for preset in CATEGORY_PRESETS}
        unknown = [key for key in requested if key not in by_key]
        if unknown:
            return [], [], f"Unknown category preset: {unknown[0]}"

        created: List[InventoryCategory] = []
        skipped: List[str] = []
        try:
            # The same lock create_category's sibling-name check takes, so a
            # preset and a hand-made category of one name cannot both land.
            await lock_organization_scope(
                self.db, organization_id, INVENTORY_CATEGORY_NAMES
            )
            taken = await self._taken_category_names(organization_id, for_update=True)
            for key in requested:
                preset = by_key[key]
                if preset["name"].strip().lower() in taken:
                    skipped.append(preset["name"])
                    continue
                category = InventoryCategory(
                    organization_id=str(organization_id),
                    created_by=str(created_by),
                    name=preset["name"],
                    description=preset["description"],
                    item_type=preset["item_type"],
                    requires_assignment=preset["requires_assignment"],
                    requires_serial_number=preset["requires_serial_number"],
                    requires_maintenance=preset["requires_maintenance"],
                    nfpa_tracking_enabled=preset["nfpa_tracking_enabled"],
                    low_stock_threshold=preset["low_stock_threshold"],
                )
                self.db.add(category)
                created.append(category)
                taken.add(preset["name"].strip().lower())

            if created:
                await self.db.commit()
                for category in created:
                    await self.db.refresh(category)
            return created, skipped, None
        except Exception as e:
            await self.db.rollback()
            logger.error(f"Failed to apply category presets: {e}")
            return [], [], str(e)
