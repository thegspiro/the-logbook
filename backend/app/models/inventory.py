"""
Inventory Database Models

SQLAlchemy models for inventory management including items, categories,
assignments, checkouts, and maintenance records.
"""

import enum
from datetime import date, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Any, List, Optional

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    event,
)
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import or_
from sqlalchemy.ext.hybrid import hybrid_property
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.sql import ColumnElement, func

from app.core.database import Base
from app.core.encrypted_types import EncryptedText
from app.core.utils import generate_uuid
from app.models.nfc_tag import NfcCredentialType
from app.utils.label_renderer import printable_label_value

if TYPE_CHECKING:
    from app.models.location import Location
    from app.models.user import User


def _enum_values(enum_cls):
    """Extract string values from a (str, Enum) for SQLAlchemy's values_callable."""
    return [e.value for e in enum_cls]


class ItemType(str, enum.Enum):
    """Type of inventory item.

    Also the domain axis: ``MEDICAL`` is what separates the medical-supply
    page from the gear-and-uniforms page, so a department can hand EMS stock
    to a supply officer without handing over the uniform closet.

    New members are appended, never inserted. MySQL stores an ENUM as the
    member's ordinal, so reordering this list silently reassigns the type of
    every existing category.
    """

    UNIFORM = "uniform"  # Shirts, jackets, Class A brass
    PPE = "ppe"  # Personal Protective Equipment
    TOOL = "tool"  # Hand tools, power tools
    EQUIPMENT = "equipment"  # Rescue equipment, hand-carried tools
    VEHICLE = "vehicle"  # Fire engines, ambulances, utility vehicles
    ELECTRONICS = "electronics"  # Radios, tablets, computers, cameras
    CONSUMABLE = "consumable"  # Items that get used up
    OTHER = "other"
    MEDICAL = "medical"  # EMS supplies — lot- and expiration-tracked


# The medical-supply domain, as a set rather than an equality check so a
# department that later splits it further (controlled substances kept apart
# from consumables, say) widens the domain in one place and every permission
# gate, list filter and nav entry follows.
MEDICAL_ITEM_TYPES: frozenset[ItemType] = frozenset({ItemType.MEDICAL})


class ItemCondition(str, enum.Enum):
    """Current condition of item"""

    EXCELLENT = "excellent"
    GOOD = "good"
    FAIR = "fair"
    POOR = "poor"
    DAMAGED = "damaged"
    OUT_OF_SERVICE = "out_of_service"
    RETIRED = "retired"


class ItemStatus(str, enum.Enum):
    """Status of inventory item"""

    AVAILABLE = "available"  # Available for checkout
    ASSIGNED = "assigned"  # Permanently assigned to member
    CHECKED_OUT = "checked_out"  # Temporarily checked out
    IN_MAINTENANCE = "in_maintenance"  # Being serviced
    LOST = "lost"
    STOLEN = "stolen"
    RETIRED = "retired"


class MaintenanceType(str, enum.Enum):
    """Type of maintenance"""

    INSPECTION = "inspection"
    REPAIR = "repair"
    CLEANING = "cleaning"
    TESTING = "testing"
    CALIBRATION = "calibration"
    REPLACEMENT = "replacement"
    PREVENTIVE = "preventive"
    # NFPA 1851 inspection levels
    ROUTINE_INSPECTION = "routine_inspection"
    ADVANCED_INSPECTION = "advanced_inspection"
    INDEPENDENT_INSPECTION = "independent_inspection"
    ADVANCED_CLEANING = "advanced_cleaning"
    DECONTAMINATION = "decontamination"


class NFPAInspectionLevel(str, enum.Enum):
    """NFPA 1851 inspection classification"""

    ROUTINE = "routine"  # After each use / regular visual
    ADVANCED = "advanced"  # Annual per NFPA 1851 Ch. 7
    INDEPENDENT = "independent"  # ISP organization per NFPA 1851 Ch. 8


class ContaminationLevel(str, enum.Enum):
    """Contamination classification per NFPA 1851"""

    NONE = "none"
    LIGHT = "light"  # Routine cleaning sufficient
    MODERATE = "moderate"  # Advanced cleaning required
    HEAVY = "heavy"  # Decontamination / may require retirement
    GROSS = "gross"  # Immediate retirement


class ExposureType(str, enum.Enum):
    """Types of hazardous exposure events"""

    STRUCTURE_FIRE = "structure_fire"
    VEHICLE_FIRE = "vehicle_fire"
    WILDLAND_FIRE = "wildland_fire"
    HAZMAT = "hazmat"
    BLOODBORNE_PATHOGEN = "bloodborne_pathogen"
    CHEMICAL = "chemical"
    SMOKE = "smoke"
    OTHER = "other"


class ChargeStatus(str, enum.Enum):
    """Cost recovery status for lost/damaged items"""

    NONE = "none"
    PENDING = "pending"
    CHARGED = "charged"
    WAIVED = "waived"


class DepartureType(str, enum.Enum):
    """Type of member departure"""

    DROPPED_VOLUNTARY = "dropped_voluntary"
    DROPPED_INVOLUNTARY = "dropped_involuntary"
    RETIRED = "retired"


class WriteOffReason(str, enum.Enum):
    """Reason for writing off an item"""

    LOST = "lost"
    DAMAGED_BEYOND_REPAIR = "damaged_beyond_repair"
    OBSOLETE = "obsolete"
    STOLEN = "stolen"
    OTHER = "other"


class NFPARecommendation(str, enum.Enum):
    """Overall recommendation from an NFPA inspection"""

    PASS = "pass"
    REPAIR = "repair"
    ADVANCED_CLEANING = "advanced_cleaning"
    RETIRE = "retire"


class StandardSize(str, enum.Enum):
    """Standard clothing/equipment sizes"""

    XXS = "xxs"
    XS = "xs"
    S = "s"
    M = "m"
    L = "l"
    XL = "xl"
    XXL = "xxl"
    XXXL = "xxxl"
    XXXXL = "xxxxl"
    # Numeric sizes (for boots, gloves, etc.)
    SIZE_6 = "6"
    SIZE_6_5 = "6.5"
    SIZE_7 = "7"
    SIZE_7_5 = "7.5"
    SIZE_8 = "8"
    SIZE_8_5 = "8.5"
    SIZE_9 = "9"
    SIZE_9_5 = "9.5"
    SIZE_10 = "10"
    SIZE_10_5 = "10.5"
    SIZE_11 = "11"
    SIZE_11_5 = "11.5"
    SIZE_12 = "12"
    SIZE_12_5 = "12.5"
    SIZE_13 = "13"
    SIZE_14 = "14"
    SIZE_15 = "15"
    # Waist sizes
    SIZE_28 = "28"
    SIZE_30 = "30"
    SIZE_32 = "32"
    SIZE_34 = "34"
    SIZE_36 = "36"
    SIZE_38 = "38"
    SIZE_40 = "40"
    SIZE_42 = "42"
    SIZE_44 = "44"
    SIZE_46 = "46"
    ONE_SIZE = "one_size"
    CUSTOM = "custom"


class GarmentStyle(str, enum.Enum):
    """Style/cut for garment items"""

    SHORT_SLEEVE = "short_sleeve"
    LONG_SLEEVE = "long_sleeve"
    MENS = "mens"
    WOMENS = "womens"
    UNISEX = "unisex"
    V_NECK = "v_neck"
    CREW_NECK = "crew_neck"
    POLO = "polo"
    BUTTON_DOWN = "button_down"
    QUARTER_ZIP = "quarter_zip"


class AssignmentType(str, enum.Enum):
    """Type of assignment"""

    PERMANENT = "permanent"  # Permanently assigned (shows on user dashboard)
    TEMPORARY = "temporary"  # Temporary checkout


class TrackingType(str, enum.Enum):
    """How inventory items are tracked"""

    INDIVIDUAL = (
        "individual"  # Unique item with serial number, assigned 1:1 to a member
    )
    POOL = "pool"  # Quantity-tracked pool; units are issued to members and returned


class InventoryVendor(Base):
    """
    Vendor model

    A supplier the department buys equipment from. Items, reorder requests and
    purchase history point here instead of repeating a hand-typed company name,
    so "who did we buy this from, and who do we call about it" has one answer
    per organization rather than one per record.

    Company-level contact details (main line, orders inbox, remit-to address)
    live on this row; named people at the vendor live in
    :class:`InventoryVendorContact`.
    """

    __tablename__ = "inventory_vendors"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Identity
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    account_number: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # Our account number with this vendor
    website: Mapped[Optional[str]] = mapped_column(String(255))

    # Company-level contact details
    phone: Mapped[Optional[str]] = mapped_column(String(50))
    email: Mapped[Optional[str]] = mapped_column(String(255))
    fax: Mapped[Optional[str]] = mapped_column(String(50))

    # Address
    address_line1: Mapped[Optional[str]] = mapped_column(String(255))
    address_line2: Mapped[Optional[str]] = mapped_column(String(255))
    city: Mapped[Optional[str]] = mapped_column(String(100))
    state: Mapped[Optional[str]] = mapped_column(String(100))
    postal_code: Mapped[Optional[str]] = mapped_column(String(20))
    country: Mapped[Optional[str]] = mapped_column(String(100))

    # Ordering details
    payment_terms: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # e.g. "Net 30", "Credit card on order"
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Preferred vendors sort first in pickers — departments usually have one or
    # two shops they buy from and a long tail of one-off suppliers.
    is_preferred: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # Deactivated rather than deleted: items and reorder requests keep pointing
    # at a vendor the department no longer buys from, so its purchase history
    # stays readable.
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1", index=True
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Relationships
    contacts: Mapped[list["InventoryVendorContact"]] = relationship(
        "InventoryVendorContact",
        back_populates="vendor",
        cascade="all, delete-orphan",
        order_by="(InventoryVendorContact.is_primary.desc(), "
        "InventoryVendorContact.name)",
    )

    __table_args__ = (
        Index("idx_inventory_vendors_org_active", "organization_id", "is_active"),
        # One row per supplier per organization: the whole point of the table is
        # that "Galls" is one vendor, not one per item that named it.
        UniqueConstraint(
            "organization_id", "name", name="uq_inventory_vendor_org_name"
        ),
    )

    def __repr__(self):
        return f"<InventoryVendor(name={self.name}, org={self.organization_id})>"


class InventoryVendorContact(Base):
    """
    A named person at a vendor — sales rep, service desk, accounts receivable.

    Separate from the vendor row because departments deal with more than one
    person at the same company, and the rep who quotes turnout gear is not the
    number to call about a warranty claim.
    """

    __tablename__ = "inventory_vendor_contacts"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    vendor_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_vendors.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    title: Mapped[Optional[str]] = mapped_column(
        String(150)
    )  # e.g. "Account Manager", "Service Coordinator"
    email: Mapped[Optional[str]] = mapped_column(EncryptedText)
    phone: Mapped[Optional[str]] = mapped_column(EncryptedText)
    phone_extension: Mapped[Optional[str]] = mapped_column(String(20))
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # The contact shown on the vendor card and pre-filled on a reorder.
    is_primary: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    vendor: Mapped["InventoryVendor"] = relationship(
        "InventoryVendor", back_populates="contacts"
    )

    __table_args__ = (
        Index(
            "idx_inventory_vendor_contacts_org_vendor",
            "organization_id",
            "vendor_id",
        ),
    )

    def __repr__(self):
        return f"<InventoryVendorContact(name={self.name}, vendor={self.vendor_id})>"


class InventoryCategory(Base):
    """
    Inventory Category model

    Organizes inventory items into categories for better organization and reporting.
    """

    __tablename__ = "inventory_categories"

    if TYPE_CHECKING:
        # Not a column. The medical category list stamps it on loaded rows for
        # InventoryCategoryResponse (category_item_counts); declared only for
        # the type checker, as on InventoryItem.
        item_count: Optional[int]
        # Not a column either: stamped by the category lists
        # (flag_duplicate_category_names) on a grandfathered duplicate name.
        duplicate_name: bool

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Category Information
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    item_type: Mapped[ItemType] = mapped_column(
        Enum(ItemType, values_callable=_enum_values), nullable=False
    )

    # Organization
    parent_category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_categories.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Settings
    requires_assignment: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )  # Must be assigned to member
    requires_serial_number: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    requires_maintenance: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    low_stock_threshold: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # Alert when quantity falls below this
    # Self-service kiosk (NFC phase 4b): members may check items in this
    # category out themselves. Off unless a quartermaster turns it on.
    allow_self_checkout: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    # Days a kiosk loan runs before it is due back (and so can go overdue).
    # Null: kiosk loans from this category have no due date.
    self_checkout_loan_days: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )
    nfpa_tracking_enabled: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )  # Enable NFPA 1851/1852 lifecycle tracking for this category

    # Extra data
    extra_data: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Additional category-specific data

    # Status
    active: Mapped[bool] = mapped_column(
        Boolean, default=True, index=True, nullable=False, server_default="1"
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    items: Mapped[list["InventoryItem"]] = relationship(
        "InventoryItem",
        back_populates="category",
        foreign_keys="InventoryItem.category_id",
    )
    parent_category: Mapped[Optional["InventoryCategory"]] = relationship(
        "InventoryCategory", remote_side=[id], foreign_keys=[parent_category_id]
    )

    __table_args__ = (
        Index("idx_inventory_categories_org_type", "organization_id", "item_type"),
        Index("idx_inventory_categories_org_active", "organization_id", "active"),
    )


# Compared by equality, not set membership: a status reaches the model as the
# enum or as its raw string, and the two hash differently.
_MISSING_STATUSES = (ItemStatus.LOST, ItemStatus.STOLEN)


class InventoryItem(Base):
    """
    Inventory Item model

    Represents individual items in the inventory system with full tracking
    of serial numbers, purchase info, condition, maintenance, and assignments.
    """

    __tablename__ = "inventory_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_categories.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )

    # Basic Information
    name: Mapped[str] = mapped_column(String(255), nullable=False, index=True)
    description: Mapped[Optional[str]] = mapped_column(Text)
    manufacturer: Mapped[Optional[str]] = mapped_column(String(255))
    model_number: Mapped[Optional[str]] = mapped_column(String(255))
    # Other names the item goes by ("BVM" for "Bag Valve Mask"). The checklist
    # matcher looks through them when it proposes a catalog item. Canonical
    # shape is None or a list of distinct strings, settled on write by
    # app.utils.item_aliases.normalize_aliases.
    also_called: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)

    # Identification
    serial_number: Mapped[Optional[str]] = mapped_column(String(255), index=True)
    asset_tag: Mapped[Optional[str]] = mapped_column(String(255), index=True)
    barcode: Mapped[Optional[str]] = mapped_column(String(255), index=True)

    # Purchase Information
    purchase_date: Mapped[Optional[date]] = mapped_column(Date)
    purchase_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    purchase_order: Mapped[Optional[str]] = mapped_column(String(255))
    # Legacy free-text vendor name. Kept because CSV imports still carry it and
    # historical rows were never linked; `vendor_id` is the canonical link and
    # wins wherever both are set.
    vendor: Mapped[Optional[str]] = mapped_column(String(255))
    vendor_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_vendors.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    warranty_expiration: Mapped[Optional[date]] = mapped_column(Date)

    # Depreciation
    expected_lifetime_years: Mapped[Optional[int]] = mapped_column(Integer)
    current_value: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    replacement_cost: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2)
    )  # Cost to charge member for lost/damaged item

    # Physical Details
    size: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # Small, Medium, Large, or specific measurements
    standard_size: Mapped[Optional[StandardSize]] = mapped_column(
        Enum(StandardSize, values_callable=_enum_values),
        nullable=True,
    )  # Controlled vocabulary for sizes when applicable
    color: Mapped[Optional[str]] = mapped_column(String(50))
    # The ten GarmentStyle values are four orthogonal descriptors (sleeve, fit,
    # neckline, closure), so one garment carries several of them: a men's
    # long-sleeve polo is one item, not three. ``style_attributes`` holds the
    # full canonical list and ``style`` the derived primary — see
    # app/utils/garment_styles.py, which owns both the taxonomy and the
    # normalizer every write path goes through.
    #
    # ``style`` is kept in step with the list rather than deprecated: filters,
    # badges and the requestable catalog all read it, and a single value is
    # still the right answer to "what kind of shirt is this".
    style: Mapped[Optional[GarmentStyle]] = mapped_column(
        Enum(GarmentStyle, values_callable=_enum_values),
        nullable=True,
    )  # Primary garment style, derived from style_attributes
    # Plain JSON is safe here only because the list is always REPLACED
    # wholesale by the normalizer. Code that ever edits it element-wise needs
    # flag_modified(), or SQLAlchemy skips the UPDATE (CLAUDE.md pitfall #12).
    style_attributes: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    weight: Mapped[Optional[float]] = mapped_column(Float)  # Weight in pounds or kg

    # Location
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("locations.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )  # Room reference
    storage_location: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # Free-text storage area (legacy, e.g., Shelf B-3)
    storage_area_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("storage_areas.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )  # Structured storage area
    station: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # Which station it's assigned to

    # Condition & Status
    condition: Mapped[ItemCondition] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values),
        default=ItemCondition.GOOD,
        nullable=False,
        index=True,
        server_default="good",
    )
    status: Mapped[ItemStatus] = mapped_column(
        Enum(ItemStatus, values_callable=_enum_values),
        default=ItemStatus.AVAILABLE,
        nullable=False,
        index=True,
        server_default="available",
    )
    status_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Tracking mode: "individual" (serial-numbered, 1:1 assignment) or "pool" (quantity-tracked, issue/return)
    tracking_type: Mapped[TrackingType] = mapped_column(
        Enum(TrackingType, values_callable=_enum_values),
        default=TrackingType.INDIVIDUAL,
        nullable=False,
        server_default="individual",
    )

    # Variant grouping — links pool items that are size/color/style variants
    # of the same logical product (e.g., "Dept T-Shirt" in S/M/L/XL x Blue/Red)
    variant_group_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("item_variant_groups.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Quantity (for pool items)
    quantity: Mapped[int] = mapped_column(
        Integer, default=1, nullable=False, server_default="1"
    )  # On-hand / available count
    quantity_issued: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default="0"
    )  # Currently issued to members
    unit_of_measure: Mapped[Optional[str]] = mapped_column(
        String(50)
    )  # "each", "pair", "box", etc.
    reorder_point: Mapped[Optional[int]] = mapped_column(
        Integer, nullable=True
    )  # Alert when quantity <= this value
    # Carried on the apparatus only, with no stock-room supply behind it (a
    # LUCAS device, a cardiac monitor). The Medical Supplies page then counts
    # it by where it is carried rather than by a shelf it never sits on.
    apparatus_only: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Maintenance
    last_inspection_date: Mapped[Optional[date]] = mapped_column(Date)
    next_inspection_due: Mapped[Optional[date]] = mapped_column(Date)
    inspection_interval_days: Mapped[Optional[int]] = mapped_column(
        Integer
    )  # How often to inspect

    # Assignment (current assignment if any)
    assigned_to_user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    assigned_date: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Rank restriction — only members at or above this rank (sort_order <= value)
    # can request this item.  NULL means no restriction (available to all).
    min_rank_order: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Position restriction — only members holding one of these corporate
    # positions (by slug) can request this item.  NULL / empty = no restriction.
    restricted_to_positions: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # e.g. ["president", "safety_officer"]

    # Additional Data
    notes: Mapped[Optional[str]] = mapped_column(Text)
    custom_fields: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Organization-specific fields
    attachments: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Links to photos, manuals, etc.

    # Status
    active: Mapped[bool] = mapped_column(
        Boolean, default=True, index=True, nullable=False, server_default="1"
    )

    # When a quartermaster confirmed a barcode label was printed for this item,
    # and who. Null means the item still needs one. Cleared automatically when
    # the value a label encodes changes (see _clear_stale_label_mark below),
    # because the label on the shelf then no longer scans to this item.
    label_printed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True, index=True
    )
    label_printed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    category: Mapped[Optional["InventoryCategory"]] = relationship(
        "InventoryCategory", back_populates="items", foreign_keys=[category_id]
    )
    location: Mapped[Optional["Location"]] = relationship(
        "Location", foreign_keys=[location_id]
    )
    storage_area: Mapped[Optional["StorageArea"]] = relationship(
        "StorageArea", foreign_keys=[storage_area_id]
    )
    vendor_record: Mapped[Optional["InventoryVendor"]] = relationship(
        "InventoryVendor", foreign_keys=[vendor_id]
    )
    assigned_to_user: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[assigned_to_user_id]
    )
    checkout_records: Mapped[list["CheckOutRecord"]] = relationship(
        "CheckOutRecord", back_populates="item", cascade="all, delete-orphan"
    )
    maintenance_records: Mapped[list["MaintenanceRecord"]] = relationship(
        "MaintenanceRecord", back_populates="item", cascade="all, delete-orphan"
    )
    assignment_history: Mapped[list["ItemAssignment"]] = relationship(
        "ItemAssignment", back_populates="item", cascade="all, delete-orphan"
    )
    issuance_records: Mapped[list["ItemIssuance"]] = relationship(
        "ItemIssuance", back_populates="item", cascade="all, delete-orphan"
    )
    variant_group: Mapped[Optional["ItemVariantGroup"]] = relationship(
        "ItemVariantGroup", back_populates="items", foreign_keys=[variant_group_id]
    )
    lots: Mapped[list["InventoryLot"]] = relationship(
        "InventoryLot", back_populates="item", cascade="all, delete-orphan"
    )

    if TYPE_CHECKING:
        # Not columns. InventoryService stamps these on rows it has loaded so
        # InventoryItemResponse can read them (_attach_lot_stock,
        # _attach_pin_positions, _attach_group_keys). Declared only for the type
        # checker: an annotation SQLAlchemy sees would have to be mapped.
        is_lot_stocked: bool
        lot_stock: Optional[int]
        pin_position: Optional[int]
        group_key: Optional[str]
        # Stamped by the medical supply list (next_lot_expirations,
        # storage_path, apparatus_places_for_items).
        next_expiration_date: Optional[date]
        days_until_next_expiration: Optional[int]
        next_expiration_location: Optional[str]
        next_expiration_where: Optional[str]
        storage_path: Optional[str]
        apparatus_count: Optional[int]
        apparatus_places: Optional[List[str]]
        apparatus_stock: Optional[int]
        apparatus_uncounted: Optional[int]
        is_low_stock: Optional[bool]

    @hybrid_property
    def is_findable(self) -> bool:
        """Whether a scan or search should still bring the item up.

        Lost and stolen items are out of the active set, but the scan that
        finds one is how it comes back, so lookups ask this rather than
        ``active``. A retired item is not found.
        """
        return bool(self.active) or self.status in _MISSING_STATUSES

    @is_findable.inplace.expression
    @classmethod
    def _is_findable_expression(cls) -> ColumnElement[bool]:
        return or_(cls.active.is_(True), cls.status.in_(_MISSING_STATUSES))

    __table_args__ = (
        Index("idx_inventory_items_org_category", "organization_id", "category_id"),
        Index("idx_inventory_items_org_status", "organization_id", "status"),
        Index("idx_inventory_items_org_active", "organization_id", "active"),
        Index("idx_inventory_items_assigned_to", "assigned_to_user_id"),
        Index("idx_inventory_items_next_inspection", "next_inspection_due"),
        Index("idx_inventory_items_tracking_type", "organization_id", "tracking_type"),
        Index("idx_inventory_items_variant_group", "variant_group_id"),
        # Barcode, asset_tag, and serial_number uniqueness scoped per organization (multi-tenant)
        UniqueConstraint("organization_id", "barcode", name="uq_item_org_barcode"),
        UniqueConstraint("organization_id", "asset_tag", name="uq_item_org_asset_tag"),
        UniqueConstraint(
            "organization_id", "serial_number", name="uq_item_org_serial_number"
        ),
    )


_LABEL_VALUE_FIELDS = ("barcode", "asset_tag", "serial_number")


def _clear_stale_label_mark(_mapper, _connection, target: "InventoryItem") -> None:
    """Put an item back on the "needs a label" list when its label value moves.

    A mapper listener rather than a check in each writer: the value can change
    through the edit form, CSV import, variant generation, or the label PDF's
    own barcode auto-fill, and a writer that forgot the check would leave an
    item marked as labelled while its label scans to nothing.

    The printed value is compared, not the raw columns, so editing an asset tag
    on an item whose label carries its barcode keeps the mark. Core
    ``update()`` statements bypass this listener; none writes these columns.
    """
    if target.label_printed_at is None:
        return
    state = sa_inspect(target)
    changed = [f for f in _LABEL_VALUE_FIELDS if state.attrs[f].history.added]
    if not changed:
        return

    old_values: List[Any] = []
    old_values_known = True
    for field in _LABEL_VALUE_FIELDS:
        history = state.attrs[field].history
        if field not in changed:
            old_values.append(getattr(target, field))
        elif history.deleted:
            old_values.append(history.deleted[0])
        else:
            # The old value was never loaded (an expired attribute written
            # blind), so the label's value cannot be proven unchanged. Clearing
            # only returns the item to the worklist; keeping the mark could
            # hide an item whose label no longer scans.
            old_values_known = False
            break

    new_value = printable_label_value(
        target.barcode, target.asset_tag, target.serial_number
    )
    if old_values_known and printable_label_value(*old_values) == new_value:
        return
    target.label_printed_at = None
    target.label_printed_by = None


event.listen(InventoryItem, "before_update", _clear_stale_label_mark)


def _leave_active_set(
    target: InventoryItem, value: Any, oldvalue: Any, _initiator: Any
) -> None:
    """Take a lost or stolen item out of the active set, and put it back.

    INV2-31, owner decision 2026-12-16. ``active`` is what the totals, lists and
    pickers read. On the attribute rather than in each service method because a
    status is set from many places: a write-off, an item edit, and a return of
    gear that turned up, which must not come back available yet hidden. A
    retired item stays inactive; nothing brings one back.
    """
    if value in _MISSING_STATUSES:
        target.active = False
    elif oldvalue in _MISSING_STATUSES and value != ItemStatus.RETIRED:
        target.active = True


event.listen(InventoryItem.status, "set", _leave_active_set, active_history=True)


class InventoryLot(Base):
    """
    A batch/lot of a consumable inventory item held as ready stock.

    One inventory item (e.g. "4x4 Gauze") can have many lots on hand, each with
    its own lot number and expiration date. Lots are the replacement stock a
    supply officer keeps ready to swap onto apparatus during equipment checks:
    when a crew swaps in a fresh unit, its lot's quantity is decremented and the
    deployed check item inherits the lot number and expiration.
    """

    __tablename__ = "inventory_lots"

    if TYPE_CHECKING:
        # Not a column. InventoryService.list_lots stamps it on loaded rows for
        # InventoryLotResponse; declared only for the type checker, as on
        # InventoryItem.
        recalled: bool

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    inventory_item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    lot_number: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    expiration_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    quantity: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default="0"
    )  # ready units on hand
    received_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    storage_location: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    unit_cost: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=True)
    notes: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    item: Mapped["InventoryItem"] = relationship("InventoryItem", back_populates="lots")

    __table_args__ = (
        # organization_id and inventory_item_id are already single-column
        # indexed via index=True; this composite serves the "expiring stock"
        # lookup (org + expiration window).
        Index("idx_inventory_lots_org_exp", "organization_id", "expiration_date"),
    )

    def __repr__(self):
        return (
            f"<InventoryLot(item_id={self.inventory_item_id}, "
            f"lot={self.lot_number}, qty={self.quantity})>"
        )


def lot_key(lot_number: Optional[str]) -> str:
    """A lot number as recalls compare it: trimmed and lowercased.

    The Python twin of ``lower(trim(lot_number))`` in
    ``InventoryService._lot_not_recalled``; the two must agree, or a lot would
    read as recalled in one figure and not another.
    """
    return (lot_number or "").strip().lower()


class InventoryLotRecall(Base):
    """A manufacturer's recall of one lot number of one supply.

    Recorded against the supply and the lot number rather than a single lot
    row, so it reaches every unit carrying that number: the shelf lots, the
    units already deployed on an apparatus (which keep only a snapshot of the
    number, see ``CheckItemDeployedLot``), and a later delivery of the same
    lot. While active (``lifted_at`` is NULL) those units are not stock:
    they do not count as on hand and cannot be swapped onto a truck.

    ``lot_number_key`` is the number trimmed and lowercased, the form every
    reader compares on, because a notice and a label rarely agree on case.
    ``lot_number`` keeps it as entered, for display. A lifted recall stays as
    the record of what was done and why.
    """

    __tablename__ = "inventory_lot_recalls"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    inventory_item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    lot_number: Mapped[str] = mapped_column(String(100), nullable=False)
    lot_number_key: Mapped[str] = mapped_column(String(100), nullable=False)
    reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    recalled_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    recalled_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    lifted_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    lifted_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    lift_note: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    __table_args__ = (
        # Serves the per-row "is this lot recalled" lookup, which always
        # names the org and the supply and compares the key.
        Index(
            "idx_lot_recalls_org_item_key",
            "organization_id",
            "inventory_item_id",
            "lot_number_key",
        ),
    )

    def __repr__(self):
        return (
            f"<InventoryLotRecall(item_id={self.inventory_item_id}, "
            f"lot={self.lot_number}, lifted={self.lifted_at is not None})>"
        )


class ItemAssignment(Base):
    """
    Item Assignment model

    Tracks history of permanent assignments (who has had which items over time).
    """

    __tablename__ = "item_assignments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Assignment Details
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    assignment_type: Mapped[AssignmentType] = mapped_column(
        Enum(AssignmentType, values_callable=_enum_values),
        default=AssignmentType.PERMANENT,
        nullable=False,
        server_default="permanent",
    )

    # Dates
    assigned_date: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    returned_date: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    expected_return_date: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )

    # Assignment Info
    assigned_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    returned_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    assignment_reason: Mapped[Optional[str]] = mapped_column(Text)
    return_condition: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )
    return_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Status
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, index=True, nullable=False, server_default="1"
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", back_populates="assignment_history", foreign_keys=[item_id]
    )
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        Index("idx_item_assignments_org_item", "organization_id", "item_id"),
        Index("idx_item_assignments_org_user", "organization_id", "user_id"),
        Index("idx_item_assignments_org_active", "organization_id", "is_active"),
        Index("idx_item_assignments_item_active", "item_id", "is_active"),
    )


class ItemIssuance(Base):
    """
    Item Issuance model

    Tracks units issued from a pool-tracked inventory item.
    For example: "Dept T-Shirt (Medium)" has quantity=20; issuing 1 to
    a member creates an ItemIssuance, decrements the pool's quantity,
    and increments quantity_issued.  Returning reverses the operation.
    """

    __tablename__ = "item_issuances"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Which pool item and who received the issuance
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # How many units were issued (usually 1)
    quantity_issued: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    # Dates
    issued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    returned_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Audit trail
    issued_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    returned_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Context
    issue_reason: Mapped[Optional[str]] = mapped_column(Text)
    return_condition: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )
    return_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Status
    is_returned: Mapped[bool] = mapped_column(
        Boolean, default=False, index=True, nullable=False, server_default="0"
    )

    # Cost snapshot — records replacement_cost at the time of issuance
    unit_cost_at_issuance: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))

    # {lot_id: units still owed back to that lot}, for an issuance drawn from
    # the lot ledger. A lot-stocked item's `quantity` column is consulted by
    # nothing, so crediting a return there loses the units; the return has to
    # go back to the lots it came out of. NULL for an issuance taken from the
    # column ledger, and for every row written before this column existed —
    # both of which still return to `quantity`, which is right for them.
    lot_allocations: Mapped[Optional[dict[str, int]]] = mapped_column(
        JSON, nullable=True
    )

    # Cost recovery for lost/damaged items
    charge_status: Mapped[Optional[ChargeStatus]] = mapped_column(
        Enum(ChargeStatus, values_callable=_enum_values),
        default=ChargeStatus.NONE,
        server_default="none",
    )
    charge_amount: Mapped[Optional[Decimal]] = mapped_column(
        Numeric(10, 2)
    )  # Amount charged to member

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", back_populates="issuance_records", foreign_keys=[item_id]
    )
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        Index("idx_item_issuances_org_item", "organization_id", "item_id"),
        Index("idx_item_issuances_org_user", "organization_id", "user_id"),
        Index("idx_item_issuances_org_returned", "organization_id", "is_returned"),
    )


class IssuanceAllowance(Base):
    """
    Issuance Allowance model

    Defines how many units of a given category each member (by role or rank)
    can be issued per period.  E.g. "Each firefighter gets 3 polo shirts per year."
    """

    __tablename__ = "issuance_allowances"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # What category this allowance applies to
    category_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_categories.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Who this applies to — NULL means all members
    role_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("positions.id", ondelete="CASCADE")
    )

    # Limits
    max_quantity: Mapped[int] = mapped_column(
        Integer, nullable=False
    )  # Max units per period
    period_type: Mapped[Optional[str]] = mapped_column(
        String(20), default="annual"
    )  # "annual", "career", "one_time"
    is_active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    category: Mapped["InventoryCategory"] = relationship(
        "InventoryCategory", foreign_keys=[category_id]
    )

    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "category_id",
            "role_id",
            name="uq_allowance_org_cat_role",
        ),
    )


class CheckOutRecord(Base):
    """
    Check Out Record model

    Tracks temporary check-in/check-out of items from the pool.
    Used for items that aren't permanently assigned.
    """

    __tablename__ = "checkout_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Checkout Details
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    # Dates & Times
    checked_out_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    expected_return_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True)
    )
    checked_in_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), index=True
    )

    # Checkout Info
    checked_out_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )  # Who approved/logged the checkout
    checked_in_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )  # Who logged the return
    checkout_reason: Mapped[Optional[str]] = mapped_column(Text)

    # Return Condition
    checkout_condition: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )
    return_condition: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )
    damage_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Status
    is_returned: Mapped[bool] = mapped_column(
        Boolean, default=False, index=True, nullable=False, server_default="0"
    )
    is_overdue: Mapped[bool] = mapped_column(
        Boolean, default=False, index=True, nullable=False, server_default="0"
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )

    # Relationships
    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", back_populates="checkout_records", foreign_keys=[item_id]
    )
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        Index("idx_checkout_records_org_item", "organization_id", "item_id"),
        Index("idx_checkout_records_org_user", "organization_id", "user_id"),
        Index(
            "idx_checkout_records_org_returned_expected",
            "organization_id",
            "is_returned",
            "expected_return_at",
        ),
        Index("idx_checkout_records_org_overdue", "organization_id", "is_overdue"),
    )


class MaintenanceRecord(Base):
    """
    Maintenance Record model

    Tracks inspections, repairs, cleaning, and other maintenance activities.
    """

    __tablename__ = "maintenance_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Maintenance Details
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    maintenance_type: Mapped[MaintenanceType] = mapped_column(
        Enum(MaintenanceType, values_callable=_enum_values),
        nullable=False,
    )

    # Dates
    scheduled_date: Mapped[Optional[date]] = mapped_column(Date, index=True)
    completed_date: Mapped[Optional[date]] = mapped_column(Date, index=True)
    next_due_date: Mapped[Optional[date]] = mapped_column(Date, index=True)

    # Details
    performed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    vendor_name: Mapped[Optional[str]] = mapped_column(
        String(255)
    )  # If serviced by external vendor
    cost: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))

    # Condition Assessment
    condition_before: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )
    condition_after: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )

    # Work Performed
    description: Mapped[Optional[str]] = mapped_column(Text)
    parts_replaced: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of parts that were replaced
    parts_cost: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    labor_hours: Mapped[Optional[float]] = mapped_column(Float)

    # Results
    passed: Mapped[Optional[bool]] = mapped_column(Boolean)  # For inspections
    notes: Mapped[Optional[str]] = mapped_column(Text)
    issues_found: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # List of issues discovered
    attachments: Mapped[Optional[list[str]]] = mapped_column(
        JSON
    )  # Photos, service reports, etc.

    # Status
    is_completed: Mapped[bool] = mapped_column(
        Boolean, default=False, index=True, nullable=False, server_default="0"
    )

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        server_default=func.now(),
        onupdate=func.now(),
        nullable=False,
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", back_populates="maintenance_records", foreign_keys=[item_id]
    )
    technician: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[performed_by]
    )

    __table_args__ = (
        Index("idx_maintenance_records_org_item", "organization_id", "item_id"),
        Index(
            "idx_maintenance_records_org_scheduled", "organization_id", "scheduled_date"
        ),
        Index(
            "idx_maintenance_records_org_next_due", "organization_id", "next_due_date"
        ),
        Index(
            "idx_maintenance_records_org_completed", "organization_id", "is_completed"
        ),
    )


class ClearanceStatus(str, enum.Enum):
    """Status of a departure clearance"""

    INITIATED = "initiated"  # Clearance created, items being collected
    IN_PROGRESS = "in_progress"  # Some items returned, some outstanding
    COMPLETED = "completed"  # All items returned or accounted for
    CLOSED_INCOMPLETE = "closed_incomplete"  # Closed with outstanding items (write-off)


class ClearanceLineDisposition(str, enum.Enum):
    """How an individual clearance line item was resolved"""

    PENDING = "pending"  # Not yet returned
    RETURNED = "returned"  # Physically returned in acceptable condition
    RETURNED_DAMAGED = "returned_damaged"  # Returned but damaged
    WRITTEN_OFF = "written_off"  # Lost/unreturnable, written off by leadership
    WAIVED = "waived"  # Department chose not to require return


class DepartureClearance(Base):
    """
    Departure Clearance model

    Tracks the overall clearance process when a member leaves the department.
    Created when a member is dropped; completed when all outstanding items
    are returned or accounted for. Serves as the single record of the
    member's departure property pipeline.
    """

    __tablename__ = "departure_clearances"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )

    # Clearance status
    status: Mapped[ClearanceStatus] = mapped_column(
        Enum(ClearanceStatus, values_callable=_enum_values),
        default=ClearanceStatus.INITIATED,
        nullable=False,
        server_default="initiated",
    )

    # Summary counts (denormalized for quick dashboard reads)
    total_items: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    items_cleared: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    items_outstanding: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    total_value: Mapped[Decimal] = mapped_column(
        Numeric(10, 2), nullable=False, default=0, server_default="0"
    )
    value_outstanding: Mapped[Decimal] = mapped_column(
        Numeric(10, 2), nullable=False, default=0, server_default="0"
    )

    # Dates
    initiated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    return_deadline: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Who initiated and who signed off
    initiated_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    completed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Notes / context
    departure_type: Mapped[Optional[DepartureType]] = mapped_column(
        Enum(DepartureType, values_callable=_enum_values),
        nullable=True,
    )
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])
    initiated_by_user: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[initiated_by]
    )
    completed_by_user: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[completed_by]
    )
    line_items: Mapped[list["DepartureClearanceItem"]] = relationship(
        "DepartureClearanceItem",
        back_populates="clearance",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        Index("idx_departure_clearance_org_user", "organization_id", "user_id"),
        Index("idx_departure_clearance_org_status", "organization_id", "status"),
    )


class DepartureClearanceItem(Base):
    """
    Departure Clearance Line Item

    One row per outstanding item (assignment, checkout, or pool issuance)
    that a departing member must return. Tracks the disposition of each
    line — returned, damaged, written off, or waived.
    """

    __tablename__ = "departure_clearance_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    clearance_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("departure_clearances.id", ondelete="CASCADE"),
        nullable=False,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )

    # What type of record this line refers to
    source_type: Mapped[str] = mapped_column(
        String(20), nullable=False
    )  # "assignment", "checkout", "issuance"
    source_id: Mapped[str] = mapped_column(
        String(36), nullable=False
    )  # ID of the ItemAssignment / CheckOutRecord / ItemIssuance

    # Snapshot of item info at clearance creation (so it remains readable even if item is later retired)
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("inventory_items.id", ondelete="SET NULL"), nullable=True
    )
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    item_serial_number: Mapped[Optional[str]] = mapped_column(String(255))
    item_asset_tag: Mapped[Optional[str]] = mapped_column(String(255))
    item_value: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    quantity: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    # Resolution
    disposition: Mapped[ClearanceLineDisposition] = mapped_column(
        Enum(ClearanceLineDisposition, values_callable=_enum_values),
        default=ClearanceLineDisposition.PENDING,
        nullable=False,
        server_default="pending",
    )
    return_condition: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )
    resolved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )
    resolution_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    clearance: Mapped["DepartureClearance"] = relationship(
        "DepartureClearance", back_populates="line_items", foreign_keys=[clearance_id]
    )
    item: Mapped[Optional["InventoryItem"]] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    resolved_by_user: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[resolved_by]
    )

    __table_args__ = (
        Index("idx_clearance_item_disposition", "clearance_id", "disposition"),
        Index("idx_clearance_item_org", "organization_id"),
    )


class InventoryActionType(str, enum.Enum):
    """Types of inventory actions that generate notifications"""

    ASSIGNED = "assigned"  # Individual item permanently assigned
    UNASSIGNED = "unassigned"  # Individual item returned / unassigned
    ISSUED = "issued"  # Pool item units issued to member
    RETURNED = "returned"  # Pool item units returned to pool
    CHECKED_OUT = "checked_out"  # Individual item temporarily checked out
    CHECKED_IN = "checked_in"  # Individual item checked back in
    RETIRED = "retired"  # Item retired / decommissioned


class InventoryNotificationQueue(Base):
    """
    Queues inventory change events for delayed, consolidated email
    notifications.  A scheduled task processes records older than 1 hour,
    groups them per member, nets out offsetting actions (e.g. issue + return
    of the same item cancel out), and sends a single email per member
    summarising the net changes.
    """

    __tablename__ = "inventory_notification_queue"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )

    # What happened
    action_type: Mapped[InventoryActionType] = mapped_column(
        Enum(InventoryActionType, values_callable=_enum_values),
        nullable=False,
    )

    # Item snapshot (readable even if item is later retired)
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("inventory_items.id", ondelete="SET NULL"), nullable=True
    )
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    item_serial_number: Mapped[Optional[str]] = mapped_column(String(255))
    item_asset_tag: Mapped[Optional[str]] = mapped_column(String(255))
    quantity: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    # Who performed the action
    performed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Processing state
    processed: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    processed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # Circuit-breaker fields: track delivery attempts so a persistently
    # failing email destination (e.g. expired SMTP creds) eventually stops
    # retrying instead of looping forever and spamming the logs.
    attempt_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    last_attempt_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Timestamps
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), nullable=False
    )

    # Relationships
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])
    item: Mapped[Optional["InventoryItem"]] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )

    __table_args__ = (
        Index("idx_inv_notif_queue_pending", "processed", "created_at"),
        Index("idx_inv_notif_queue_org_user", "organization_id", "user_id"),
    )


class PropertyReturnReminder(Base):
    """
    Tracks which property-return reminder notices have been sent to
    dropped members so we don't send duplicates.
    """

    __tablename__ = "property_return_reminders"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    reminder_type: Mapped[str] = mapped_column(
        String(20), nullable=False
    )  # "30_day" or "90_day"
    items_outstanding: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    total_value_outstanding: Mapped[Decimal] = mapped_column(
        Numeric(10, 2), nullable=False, default=0, server_default="0"
    )
    sent_to_member: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    sent_to_admin: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    sent_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    # Relationships
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        Index("idx_prop_reminder_org_user", "organization_id", "user_id"),
        Index("idx_prop_reminder_type", "user_id", "reminder_type"),
    )

    def __repr__(self):
        return f"<PropertyReturnReminder(user_id={self.user_id}, type={self.reminder_type})>"


class RequestType(str, enum.Enum):
    """Type of equipment request"""

    CHECKOUT = "checkout"  # Temporary checkout
    ISSUANCE = "issuance"  # Pool item issuance
    PURCHASE = "purchase"  # Request to purchase new item
    RETURN = "return"  # Member-initiated return request (requires QM approval)


class RequestStatus(str, enum.Enum):
    """Status of equipment request"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"
    FULFILLED = "fulfilled"


class RequestPriority(str, enum.Enum):
    """Priority of equipment request"""

    LOW = "low"
    NORMAL = "normal"
    HIGH = "high"


class EquipmentRequest(Base):
    """
    Equipment Request model

    Members can request equipment checkouts, pool issuances, or purchases.
    Admins/quartermasters review and approve/deny requests.
    """

    __tablename__ = "equipment_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Requester
    requester_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # What they're requesting
    item_name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # Description of what's needed
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("inventory_items.id", ondelete="SET NULL"), nullable=True
    )  # Specific item (optional)
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_categories.id", ondelete="SET NULL"),
        nullable=True,
    )  # Category (optional)
    quantity: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    request_type: Mapped[RequestType] = mapped_column(
        Enum(RequestType, values_callable=_enum_values),
        nullable=False,
        default=RequestType.CHECKOUT,
    )
    # The member's intent is deliberately separate from the transaction the
    # quartermaster ultimately chooses to satisfy the request.
    requested_duration: Mapped[str] = mapped_column(
        String(20), nullable=False, default="temporary"
    )
    # The size the member asked for, kept apart from ``item_id`` on purpose: a
    # member may need a size the department does not stock, and the request is
    # how the quartermaster learns that. ``item_id`` is NULL in exactly that
    # case, so this column is the only record of what was actually wanted.
    requested_size: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    priority: Mapped[RequestPriority] = mapped_column(
        Enum(RequestPriority, values_callable=_enum_values),
        nullable=False,
        default=RequestPriority.NORMAL,
    )
    reason: Mapped[Optional[str]] = mapped_column(Text)

    # Review
    status: Mapped[RequestStatus] = mapped_column(
        Enum(RequestStatus, values_callable=_enum_values),
        nullable=False,
        default=RequestStatus.PENDING,
        index=True,
    )
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    review_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Fulfillment — set when an approved request is turned into an actual
    # issuance/checkout/assignment, linking the request back to the record
    # that satisfied it.
    fulfilled_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    fulfilled_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    # One of: "issuance", "checkout", "assignment"
    fulfillment_type: Mapped[Optional[str]] = mapped_column(String(20))
    # ID of the ItemIssuance / CheckOutRecord / ItemAssignment created
    fulfillment_reference_id: Mapped[Optional[str]] = mapped_column(String(36))

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    requester: Mapped["User"] = relationship("User", foreign_keys=[requester_id])
    reviewer: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[reviewed_by]
    )
    fulfiller: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[fulfilled_by]
    )
    item: Mapped[Optional["InventoryItem"]] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    category: Mapped[Optional["InventoryCategory"]] = relationship(
        "InventoryCategory", foreign_keys=[category_id]
    )

    __table_args__ = (
        Index("idx_equip_requests_org_status", "organization_id", "status"),
        Index("idx_equip_requests_requester", "requester_id", "status"),
    )


class StorageLocationType(str, enum.Enum):
    """Type of storage location in the hierarchy"""

    RACK = "rack"  # Storage rack or closet
    SHELF = "shelf"  # Shelf within a rack/closet
    BOX = "box"  # Box (may be on a shelf or standalone)
    CABINET = "cabinet"  # Cabinet or locker
    DRAWER = "drawer"  # Drawer within a cabinet
    BIN = "bin"  # Bin or container
    OTHER = "other"


class InventoryAuditFrequency(str, enum.Enum):
    """How often a storage area should be audited by NFC tap. No frequency
    (a null column) means the area is not on a schedule."""

    WEEKLY = "weekly"
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    YEARLY = "yearly"


class StorageArea(Base):
    """
    Storage Area model

    Provides structured storage location hierarchy within rooms/locations.
    Hierarchy: Room (Location) → Storage Area → Rack/Closet → Shelf → Box

    Each storage area can have a parent, enabling flexible nesting:
    - A rack belongs to a room (via location_id)
    - A shelf belongs to a rack (via parent_id)
    - A box belongs to a shelf (via parent_id) or directly to a room
    """

    __tablename__ = "storage_areas"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Name and label (e.g., "Rack A", "Shelf 3", "Box 12")
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    label: Mapped[Optional[str]] = mapped_column(
        String(100)
    )  # Short label/number for quick reference
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Type of storage location
    storage_type: Mapped[StorageLocationType] = mapped_column(
        Enum(StorageLocationType, values_callable=_enum_values),
        nullable=False,
    )

    # Hierarchy: parent storage area (e.g., shelf's parent = rack)
    parent_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("storage_areas.id", ondelete="CASCADE")
    )

    # Room/location this storage area belongs to (top-level only; children inherit)
    location_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("locations.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Optional: barcode or QR code for scanning
    barcode: Mapped[Optional[str]] = mapped_column(String(255))

    # How often this area should be audited by NFC tap (NFC phase 4). Null:
    # not on a schedule. Due dates are computed from the latest saved audit
    # in inventory_nfc_audits, not stored, so they cannot drift from it.
    audit_frequency: Mapped[Optional[InventoryAuditFrequency]] = mapped_column(
        Enum(InventoryAuditFrequency, values_callable=_enum_values),
        nullable=True,
    )

    # Ordering within parent
    sort_order: Mapped[Optional[int]] = mapped_column(Integer, default=0)

    # Status
    is_active: Mapped[Optional[bool]] = mapped_column(Boolean, default=True, index=True)

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    parent: Mapped[Optional["StorageArea"]] = relationship(
        "StorageArea",
        remote_side=[id],
        foreign_keys=[parent_id],
        back_populates="children",
    )
    children: Mapped[list["StorageArea"]] = relationship(
        "StorageArea",
        foreign_keys=[parent_id],
        cascade="all, delete-orphan",
        back_populates="parent",
    )
    location: Mapped[Optional["Location"]] = relationship(
        "Location", foreign_keys=[location_id]
    )

    __table_args__ = (
        Index("idx_storage_areas_org", "organization_id"),
        Index("idx_storage_areas_parent", "parent_id"),
        Index("idx_storage_areas_location", "location_id"),
    )


class WriteOffStatus(str, enum.Enum):
    """Status of a write-off request"""

    PENDING = "pending"
    APPROVED = "approved"
    DENIED = "denied"


class WriteOffRequest(Base):
    """
    Write-Off Request model

    When an inventory item is lost, damaged beyond repair, or otherwise needs
    to be removed from active inventory, a write-off request is created.
    Items above a configurable value threshold require supervisor approval
    before the write-off is finalized. Lower-value items may be auto-approved
    by quartermasters.
    """

    __tablename__ = "inventory_write_offs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # The item being written off
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("inventory_items.id", ondelete="SET NULL"), nullable=True
    )
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    item_serial_number: Mapped[Optional[str]] = mapped_column(String(255))
    item_asset_tag: Mapped[Optional[str]] = mapped_column(String(255))
    item_value: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))

    # Reason / justification
    reason: Mapped[WriteOffReason] = mapped_column(
        Enum(WriteOffReason, values_callable=_enum_values),
        nullable=False,
        default=WriteOffReason.LOST,
    )
    description: Mapped[str] = mapped_column(Text, nullable=False)

    # Approval status
    status: Mapped[WriteOffStatus] = mapped_column(
        Enum(WriteOffStatus, values_callable=_enum_values),
        nullable=False,
        default=WriteOffStatus.PENDING,
        index=True,
        server_default="pending",
    )

    # Who requested and who reviewed
    requested_by: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT"), nullable=False
    )
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    review_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Optional link to departure clearance
    clearance_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("departure_clearances.id", ondelete="SET NULL"),
        nullable=True,
    )
    clearance_item_id: Mapped[Optional[str]] = mapped_column(String(36))

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    item: Mapped[Optional["InventoryItem"]] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    requester: Mapped["User"] = relationship("User", foreign_keys=[requested_by])
    reviewer: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[reviewed_by]
    )
    clearance: Mapped[Optional["DepartureClearance"]] = relationship(
        "DepartureClearance", foreign_keys=[clearance_id]
    )

    __table_args__ = (
        Index("idx_write_off_org_status", "organization_id", "status"),
        Index("idx_write_off_item", "item_id"),
    )


# ============================================
# NFPA 1851/1852 Compliance Models
# ============================================


class NFPAItemCompliance(Base):
    """
    NFPA 1851/1852 compliance record for PPE and SCBA items.

    Stores lifecycle dates, ensemble grouping, and SCBA-specific fields
    required by NFPA standards.  One-to-one with InventoryItem; only
    created when the item's category has nfpa_tracking_enabled = True.
    """

    __tablename__ = "nfpa_item_compliance"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # NFPA 1851 §10.1.2 — Lifecycle Dates
    manufacture_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    first_in_service_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    expected_retirement_date: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True
    )
    retirement_reason: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    is_retired_by_age: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # Ensemble tracking — group coat + pants + helmet + gloves + boots
    ensemble_id: Mapped[Optional[str]] = mapped_column(
        String(36), nullable=True, index=True
    )
    ensemble_role: Mapped[Optional[str]] = mapped_column(
        String(50), nullable=True
    )  # "coat", "pants", "helmet", "gloves", "boots", "hood"

    # SCBA-specific (NFPA 1852)
    cylinder_manufacture_date: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True
    )
    cylinder_expiration_date: Mapped[Optional[date]] = mapped_column(
        Date, nullable=True
    )
    hydrostatic_test_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    hydrostatic_test_due: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    flow_test_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    flow_test_due: Mapped[Optional[date]] = mapped_column(Date, nullable=True)

    # Last known contamination level
    contamination_level: Mapped[Optional[ContaminationLevel]] = mapped_column(
        Enum(ContaminationLevel, values_callable=_enum_values),
        default=ContaminationLevel.NONE,
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )

    __table_args__ = (
        Index("idx_nfpa_compliance_ensemble", "organization_id", "ensemble_id"),
        Index(
            "idx_nfpa_compliance_retirement",
            "organization_id",
            "expected_retirement_date",
        ),
    )


class NFPAInspectionDetail(Base):
    """
    NFPA-specific inspection fields extending a MaintenanceRecord.

    When a maintenance record is created for an NFPA-tracked item with
    maintenance_type in (inspection, routine_inspection, advanced_inspection,
    independent_inspection), this record stores the structured pass/fail
    results required by NFPA 1851 Chapters 6-8.
    """

    __tablename__ = "nfpa_inspection_details"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    maintenance_record_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("maintenance_records.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # NFPA 1851 inspection level
    inspection_level: Mapped[NFPAInspectionLevel] = mapped_column(
        Enum(NFPAInspectionLevel, values_callable=_enum_values),
        nullable=False,
    )

    # Structured pass/fail assessments (NFPA 1851 Ch. 6-8)
    thermal_damage: Mapped[Optional[bool]] = mapped_column(
        Boolean, nullable=True
    )  # True = passed
    moisture_barrier: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    seam_integrity: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    reflective_trim: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    closure_systems: Mapped[Optional[bool]] = mapped_column(
        Boolean, nullable=True
    )  # Zippers, hooks, snaps
    liner_integrity: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)

    # Contamination assessment
    contamination_level: Mapped[Optional[ContaminationLevel]] = mapped_column(
        Enum(ContaminationLevel, values_callable=_enum_values),
        nullable=True,
    )

    # SCBA-specific inspection fields
    facepiece_seal: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    regulator_function: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)
    cylinder_pressure: Mapped[Optional[float]] = mapped_column(
        Float, nullable=True
    )  # psi at inspection
    low_air_alarm: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)

    # Overall recommendation
    recommendation: Mapped[Optional[NFPARecommendation]] = mapped_column(
        Enum(NFPARecommendation, values_callable=_enum_values),
        nullable=True,
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    maintenance_record: Mapped["MaintenanceRecord"] = relationship(
        "MaintenanceRecord", foreign_keys=[maintenance_record_id]
    )

    __table_args__ = (
        Index("idx_nfpa_inspection_org_level", "organization_id", "inspection_level"),
    )


class NFPAExposureRecord(Base):
    """
    Tracks hazardous exposure events for NFPA-tracked PPE items.

    NFPA 1851 §6.2 requires recording exposure events (fire, hazmat,
    bloodborne pathogen) so that appropriate cleaning and inspection
    can be performed.
    """

    __tablename__ = "nfpa_exposure_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Exposure details
    exposure_type: Mapped[ExposureType] = mapped_column(
        Enum(ExposureType, values_callable=_enum_values),
        nullable=False,
    )
    exposure_date: Mapped[date] = mapped_column(Date, nullable=False)
    incident_number: Mapped[Optional[str]] = mapped_column(
        String(100), nullable=True
    )  # CAD / incident reference
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    # Decontamination status
    decon_required: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    decon_completed: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )
    decon_completed_date: Mapped[Optional[date]] = mapped_column(Date, nullable=True)
    decon_method: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    # Who was using the item during exposure
    user_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    user: Mapped[Optional["User"]] = relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        Index("idx_nfpa_exposure_org_item", "organization_id", "item_id"),
        Index("idx_nfpa_exposure_org_date", "organization_id", "exposure_date"),
    )


class ReturnRequestStatus(str, enum.Enum):
    """Status of a member-initiated return request"""

    REQUESTED = "requested"
    RECEIVED = "received"
    INSPECTED = "inspected"
    DENIED = "denied"
    COMPLETED = "completed"


class ReturnRequestType(str, enum.Enum):
    """What type of hold is being returned"""

    ASSIGNMENT = "assignment"  # Permanently assigned item
    ISSUANCE = "issuance"  # Pool-issued item
    CHECKOUT = "checkout"  # Temporarily checked-out item


class ReturnRequest(Base):
    """
    Member-initiated return request.

    Members notify the quartermaster that they intend to return equipment.
    Only a quartermaster recording physical receipt can close the holding;
    the member's report remains alongside the independent inspection.
    """

    __tablename__ = "return_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Who is requesting the return
    requester_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )

    # What they want to return
    return_type: Mapped[ReturnRequestType] = mapped_column(
        Enum(ReturnRequestType, values_callable=_enum_values),
        nullable=False,
    )
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # Snapshot for display

    # Link to specific record being returned
    assignment_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("item_assignments.id", ondelete="SET NULL"),
        nullable=True,
    )
    issuance_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("item_issuances.id", ondelete="SET NULL"), nullable=True
    )
    checkout_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("checkout_records.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Member-reported details
    quantity_returning: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    reported_condition: Mapped[ItemCondition] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values),
        nullable=False,
        default=ItemCondition.GOOD,
    )
    member_notes: Mapped[Optional[str]] = mapped_column(Text)

    # Review
    status: Mapped[ReturnRequestStatus] = mapped_column(
        Enum(ReturnRequestStatus, values_callable=_enum_values),
        nullable=False,
        default=ReturnRequestStatus.REQUESTED,
        index=True,
    )
    reviewed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    review_notes: Mapped[Optional[str]] = mapped_column(Text)
    observed_condition: Mapped[Optional[ItemCondition]] = mapped_column(
        Enum(ItemCondition, values_callable=_enum_values)
    )
    verified_identifier: Mapped[Optional[str]] = mapped_column(String(255))
    received_quantity: Mapped[Optional[int]] = mapped_column(Integer)
    follow_up_type: Mapped[Optional[str]] = mapped_column(String(32))
    follow_up_id: Mapped[Optional[str]] = mapped_column(String(36))

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    requester: Mapped["User"] = relationship("User", foreign_keys=[requester_id])
    reviewer: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[reviewed_by]
    )
    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )

    __table_args__ = (
        Index("idx_return_requests_org_status", "organization_id", "status"),
        Index("idx_return_requests_requester", "requester_id", "status"),
    )


class ReorderStatus(str, enum.Enum):
    """Status of a reorder request"""

    PENDING = "pending"
    APPROVED = "approved"
    ORDERED = "ordered"
    PARTIALLY_RECEIVED = "partially_received"
    RECEIVED = "received"
    CANCELLED = "cancelled"


class ReorderUrgency(str, enum.Enum):
    """Urgency of a reorder request"""

    LOW = "low"
    NORMAL = "normal"
    HIGH = "high"
    CRITICAL = "critical"


class ReorderRequest(Base):
    """
    Tracks reorder requests for inventory items that have dropped below
    their reorder point or low stock threshold.  Admins/quartermasters
    create requests, track ordering status, and record receipt of goods.
    """

    __tablename__ = "reorder_requests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # What to reorder
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="SET NULL"),
        nullable=True,
    )
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    quantity_requested: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    quantity_received: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    # Vendor / ordering details. `vendor` / `vendor_contact` are the legacy
    # free-text fields; `vendor_id` links the request to a tracked vendor and
    # wins for display wherever both are set.
    vendor: Mapped[Optional[str]] = mapped_column(String(255))
    vendor_contact: Mapped[Optional[str]] = mapped_column(String(255))
    vendor_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_vendors.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    estimated_unit_cost: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    actual_unit_cost: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    purchase_order_number: Mapped[Optional[str]] = mapped_column(String(255))
    expected_delivery_date: Mapped[Optional[date]] = mapped_column(Date)

    # Status workflow
    status: Mapped[ReorderStatus] = mapped_column(
        Enum(ReorderStatus, values_callable=_enum_values),
        nullable=False,
        default=ReorderStatus.PENDING,
        index=True,
        server_default="pending",
    )
    urgency: Mapped[ReorderUrgency] = mapped_column(
        Enum(ReorderUrgency, values_callable=_enum_values),
        nullable=False,
        default=ReorderUrgency.NORMAL,
        server_default="normal",
    )
    notes: Mapped[Optional[str]] = mapped_column(Text)

    # Audit trail
    requested_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    ordered_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))
    received_at: Mapped[Optional[datetime]] = mapped_column(DateTime(timezone=True))

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    item: Mapped[Optional["InventoryItem"]] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    category: Mapped[Optional["InventoryCategory"]] = relationship(
        "InventoryCategory", foreign_keys=[category_id]
    )
    requester: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[requested_by]
    )
    approver: Mapped[Optional["User"]] = relationship(
        "User", foreign_keys=[approved_by]
    )
    vendor_record: Mapped[Optional["InventoryVendor"]] = relationship(
        "InventoryVendor", foreign_keys=[vendor_id]
    )
    receipts: Mapped[list["ReorderReceipt"]] = relationship(
        "ReorderReceipt", back_populates="reorder_request"
    )

    __table_args__ = (
        Index("idx_reorder_org_status", "organization_id", "status"),
        Index("idx_reorder_item", "item_id"),
    )


class ReorderReceipt(Base):
    """Immutable receipt history; one client receipt key may affect stock once."""

    __tablename__ = "reorder_receipts"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    reorder_request_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("reorder_requests.id", ondelete="CASCADE"),
        nullable=False,
    )
    inventory_lot_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("inventory_lots.id", ondelete="RESTRICT"), nullable=False
    )
    idempotency_key: Mapped[str] = mapped_column(String(100), nullable=False)
    quantity: Mapped[int] = mapped_column(Integer, nullable=False)
    unit_cost: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2), nullable=True)
    storage_location: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)
    received_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    received_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    reorder_request: Mapped["ReorderRequest"] = relationship(
        "ReorderRequest", back_populates="receipts"
    )
    __table_args__ = (
        UniqueConstraint(
            "reorder_request_id", "idempotency_key", name="uq_reorder_receipt_key"
        ),
        Index("ix_reorder_receipts_request", "reorder_request_id"),
        # Every read of this table is org-scoped first (Pitfall #14a), so
        # organization_id has to lead an index of its own -- the request index
        # above cannot serve a tenancy filter.
        Index("ix_reorder_receipts_org", "organization_id", "received_at"),
    )


class StockRequestKind(str, enum.Enum):
    """What a stock request did; one key may be used once for each."""

    DELIVERY = "delivery"
    POOL_ISSUE = "pool_issue"
    POOL_RETURN = "pool_return"
    KIT_ISSUE = "kit_issue"


class InventoryStockRequest(Base):
    """The client's key for one stock change, so a resend applies it once.

    A delivery, a pool issue or a partial return whose answer was lost is sent
    again with the same key, and the unique constraint is what stops the second
    one from moving stock (owner decision INV2-13; the shape ReorderReceipt
    gives a reorder's receipts). Committed with the change itself, so a request
    that was refused leaves no row and can be corrected and resent.
    """

    __tablename__ = "inventory_stock_requests"
    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("organizations.id", ondelete="CASCADE"), nullable=False
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(100), nullable=False)
    # What the request was about: the item, the issuance or the kit. NULL for a
    # delivery of several items.
    target_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    # The rows it made, for answering a resend as the first was answered.
    result_ids: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    __table_args__ = (
        UniqueConstraint(
            "organization_id",
            "kind",
            "idempotency_key",
            name="uq_inventory_stock_request_key",
        ),
    )


# ============================================
# Variant Group & Kit Models
# ============================================


class ItemVariantGroup(Base):
    """
    Groups pool items that are size/color/style variants of the same
    logical product.  E.g., "Dept T-Shirt" groups all size/color combos.

    Quartermasters manage one group instead of hunting through a flat list.
    """

    __tablename__ = "item_variant_groups"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Display info
    name: Mapped[str] = mapped_column(
        String(255), nullable=False
    )  # e.g. "Dept Polo Shirt"
    description: Mapped[Optional[str]] = mapped_column(Text)
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_categories.id", ondelete="SET NULL"),
        nullable=True,
    )

    # Optional base attributes that apply to all variants
    base_price: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    base_replacement_cost: Mapped[Optional[Decimal]] = mapped_column(Numeric(10, 2))
    unit_of_measure: Mapped[Optional[str]] = mapped_column(String(50))

    # Status
    active: Mapped[bool] = mapped_column(
        Boolean, default=True, index=True, nullable=False, server_default="1"
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    items: Mapped[list["InventoryItem"]] = relationship(
        "InventoryItem",
        back_populates="variant_group",
        foreign_keys="InventoryItem.variant_group_id",
    )
    category: Mapped[Optional["InventoryCategory"]] = relationship(
        "InventoryCategory", foreign_keys=[category_id]
    )

    if TYPE_CHECKING:
        # Unmapped: hung on a loaded row by InventoryService for
        # ItemVariantGroupResponse to read (_attach_variant_counts).
        item_count: int
        out_of_stock_count: int

    __table_args__ = (
        Index("idx_variant_groups_org_active", "organization_id", "active"),
    )


class InventoryLabelPrint(Base):
    """One confirmed label print for an item: who confirmed it, and when.

    ``inventory_items.label_printed_at`` / ``label_printed_by`` hold only the
    latest confirmation, and the label listener clears them when the encoded
    value changes. This is the history those two columns overwrite, written
    alongside them by ``mark_labels_printed`` and never cleared.

    ``organization_id`` is denormalized so every read is org-scoped without a
    join (CLAUDE.md pitfall #14).
    """

    __tablename__ = "inventory_label_prints"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    printed_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    printed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # The value the label encoded, so a later reprint after a barcode change
    # shows which code each label carried.
    label_value: Mapped[Optional[str]] = mapped_column(String(255), nullable=True)

    printer: Mapped[Optional["User"]] = relationship("User", foreign_keys=[printed_by])

    __table_args__ = (
        Index("idx_label_prints_item_printed", "item_id", "printed_at"),
        Index("idx_label_prints_org", "organization_id"),
    )


class InventoryItemPin(Base):
    """A member's own shortlist of items, hoisted to the top of the items list.

    Per-user rather than per-organization: two quartermasters running
    different supply lines front different gear, and one curating their own
    list must not silently reorder the other's page.

    ``position`` is 0-based and ascending -- 0 is the front of the list. It is
    kept contiguous by the service on every unpin, so "move up" arithmetic
    never has to reason about gaps.

    ``organization_id`` is denormalized from the item so that every read is
    org-scoped without joining ``inventory_items`` (CLAUDE.md pitfall #14).
    """

    __tablename__ = "inventory_item_pins"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
    )

    position: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    item: Mapped["InventoryItem"] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])

    __table_args__ = (
        # One pin per member per item. Also what makes the outer join in
        # get_items() at most 1:1, so hoisting pins cannot multiply rows and
        # inflate the list's total count.
        UniqueConstraint("user_id", "item_id", name="uq_item_pin_user_item"),
        Index(
            "idx_item_pins_org_user_position",
            "organization_id",
            "user_id",
            "position",
        ),
    )


class EquipmentKit(Base):
    """
    Kit/bundle template for issuing multiple items as a set.

    E.g., "New Member Uniform Kit" = 2 polo shirts + 2 pants + 1 belt + 1 cap.
    A single "issue kit" action creates multiple issuances/assignments at once.
    """

    __tablename__ = "equipment_kits"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)

    # Who this kit is for (optional role/rank restriction)
    restricted_to_roles: Mapped[Optional[list[str]]] = mapped_column(
        JSON, nullable=True
    )  # e.g. ["firefighter"]
    min_rank_order: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    # Status
    active: Mapped[bool] = mapped_column(
        Boolean, default=True, nullable=False, server_default="1"
    )

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="RESTRICT")
    )

    # Relationships
    line_items: Mapped[list["EquipmentKitItem"]] = relationship(
        "EquipmentKitItem",
        back_populates="kit",
        cascade="all, delete-orphan",
    )

    __table_args__ = (Index("idx_kits_org_active", "organization_id", "active"),)


class EquipmentKitItem(Base):
    """
    One line item in a kit template — specifies what item/category
    to include and how many.
    """

    __tablename__ = "equipment_kit_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    kit_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("equipment_kits.id", ondelete="CASCADE"),
        nullable=False,
    )

    # What to include — either a specific item or a category (for pool items)
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="SET NULL"),
        nullable=True,
    )
    category_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_categories.id", ondelete="SET NULL"),
        nullable=True,
    )
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)  # Display name

    # How many to include
    quantity: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )

    # Whether the member picks a size variant (for pool items with variants)
    size_selectable: Mapped[bool] = mapped_column(
        Boolean, default=False, nullable=False, server_default="0"
    )

    # Optional lines may be skipped when the catalog item is unavailable or
    # cannot be issued; required lines still fail the kit operation.
    optional: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )

    # Sort order within the kit
    sort_order: Mapped[int] = mapped_column(
        Integer, default=0, nullable=False, server_default="0"
    )

    # Relationships
    kit: Mapped["EquipmentKit"] = relationship(
        "EquipmentKit", back_populates="line_items"
    )
    item: Mapped[Optional["InventoryItem"]] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    category: Mapped[Optional["InventoryCategory"]] = relationship(
        "InventoryCategory", foreign_keys=[category_id]
    )

    __table_args__ = (Index("idx_kit_items_kit", "kit_id"),)


class MemberSizePreferences(Base):
    """
    Stores a member's preferred sizes for different garment types.

    When issuing items, the system auto-suggests the correct size variant
    based on the member's preferences.
    """

    __tablename__ = "member_size_preferences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    user_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )

    # Shirt / top sizes
    shirt_size: Mapped[Optional[str]] = mapped_column(String(20))
    # DEPRECATED, and kept only to preserve the values already stored. It held
    # one value spanning four orthogonal axes, so recording "Women's" silently
    # also meant "no sleeve preference", and nothing ever read it — a switch
    # wired to nothing (CLAUDE.md pitfall #19). `garment_fit` replaces it.
    # Dropping the column is a breaking response-schema change and needs its own
    # deprecation window.
    shirt_style: Mapped[Optional[str]] = mapped_column(String(30))
    # The cut a member wears, across every garment — the one style axis that is
    # a property of the person rather than of what the department stocks. Read
    # by the requestable catalog to preselect the right variant.
    garment_fit: Mapped[Optional[str]] = mapped_column(String(20))

    # Pants / bottom sizes
    pant_waist: Mapped[Optional[str]] = mapped_column(String(10))
    pant_inseam: Mapped[Optional[str]] = mapped_column(String(10))

    # Outerwear
    jacket_size: Mapped[Optional[str]] = mapped_column(String(20))

    # Footwear
    boot_size: Mapped[Optional[str]] = mapped_column(String(10))
    boot_width: Mapped[Optional[str]] = mapped_column(
        String(10)
    )  # regular, wide, extra-wide

    # Gloves
    glove_size: Mapped[Optional[str]] = mapped_column(String(10))

    # Headwear
    hat_size: Mapped[Optional[str]] = mapped_column(String(10))

    # Generic / other
    custom_sizes: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON
    )  # Flexible key-value for org-specific needs

    # Timestamps
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    # Relationships
    user: Mapped["User"] = relationship("User", foreign_keys=[user_id])

    __table_args__ = (Index("idx_member_sizes_org", "organization_id"),)


class InventoryImpactPlan(Base):
    """
    A saved, named impact-planner scenario.

    Persists the planner's filter set so a quartermaster can re-run recurring
    plans (e.g. an annual uniform refresh) without re-entering filters.
    """

    __tablename__ = "inventory_impact_plans"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    description: Mapped[Optional[str]] = mapped_column(Text)
    # The ImpactPlannerRequest filter set (statuses, ranks, size_field, ...),
    # stored JSON-encoded (UUID values as strings).
    filters: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)

    created_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    updated_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )

    __table_args__ = (Index("idx_impact_plans_org", "organization_id"),)


class InventoryNfcTagStatus(str, enum.Enum):
    """Lifecycle state of a tag stuck to a piece of equipment.

    Unlike a member ID card, a tag here is not a credential: it names a thing,
    it does not grant anything. So ``LOST`` is not terminal — a tag that
    peeled off a helmet and turned up in the bay can go back to ``ACTIVE``.
    While ``LOST`` it resolves to nothing, because whoever found it may have
    stuck it on something else, and a tap that confidently names the wrong
    item is worse than one that names none.
    """

    ACTIVE = "active"
    LOST = "lost"


class InventoryNfcTag(Base):
    """An NFC tag physically attached to an inventory item, a storage area, or
    an apparatus compartment on an equipment checklist.

    Exactly one of ``item_id`` / ``storage_area_id`` / ``check_compartment_id``
    is set (enforced by ``ck_inventory_nfc_tags_one_target``). An item tag
    names a thing; a storage-area tag names a place, and tapping one during
    put-away is what moves items onto that shelf; a compartment tag names a
    place on a truck, and tapping one during an equipment check jumps to it.

    Only in use when the organization has switched NFC tracking on (see
    ``app/utils/inventory_nfc.py``); the table exists regardless.

    An item may carry several tags — one on the item, one on its case, a
    replacement for one that is wearing out — but a tag names exactly one
    item within an organization.

    The identifier is stored **hashed**, as it is for member ID cards
    (``models/nfc_tag.py``), even though an inventory tag grants nothing. The
    reason is the reader, not the tag: the quartermaster linking a tag holds
    the same phone that reads ID cards, and a member's card tapped here by
    mistake would otherwise leave that card's serial — which is the whole of
    its credential — in clear text in this table. Hashing with the same helper
    means that mistake leaks nothing.
    """

    __tablename__ = "inventory_nfc_tags"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    storage_area_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("storage_areas.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )
    # Compartments belong to a checklist template, not directly to the
    # organization, so a compartment tag is scoped through its template
    # (Pitfall #14a, shape b). CASCADE: replacing a template's compartments
    # wholesale (a preset or an import) recreates them with new ids, and the
    # tags on the old ones go with them.
    check_compartment_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("check_template_compartments.id", ondelete="CASCADE"),
        nullable=True,
        index=True,
    )

    # Peppered SHA-256 of the normalized identifier (the chip serial, or the
    # code written onto the tag). See services/nfc_tag_service.hash_tag_uid.
    uid_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    # Last four characters, so two tags on one item can be told apart.
    uid_preview: Mapped[str] = mapped_column(String(8), nullable=False)

    credential_type: Mapped[NfcCredentialType] = mapped_column(
        Enum(NfcCredentialType, values_callable=_enum_values),
        nullable=False,
        default=NfcCredentialType.SERIAL,
        server_default=NfcCredentialType.SERIAL.value,
    )

    # Where on the item the tag is ("Inside left cuff", "Case lid").
    label: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    status: Mapped[InventoryNfcTagStatus] = mapped_column(
        Enum(InventoryNfcTagStatus, values_callable=_enum_values),
        nullable=False,
        default=InventoryNfcTagStatus.ACTIVE,
        server_default=InventoryNfcTagStatus.ACTIVE.value,
    )

    linked_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    linked_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )

    item: Mapped[Optional["InventoryItem"]] = relationship(
        "InventoryItem", foreign_keys=[item_id]
    )
    storage_area: Mapped[Optional["StorageArea"]] = relationship(
        "StorageArea", foreign_keys=[storage_area_id]
    )

    __table_args__ = (
        # Per organization: a tag registered in one department must not be
        # discoverable by linking it in another.
        UniqueConstraint(
            "organization_id", "uid_hash", name="uq_inventory_nfc_tag_org_uid"
        ),
        Index("idx_inventory_nfc_tag_org_item", "organization_id", "item_id"),
        CheckConstraint(
            "(item_id IS NOT NULL AND storage_area_id IS NULL "
            "AND check_compartment_id IS NULL) OR "
            "(item_id IS NULL AND storage_area_id IS NOT NULL "
            "AND check_compartment_id IS NULL) OR "
            "(item_id IS NULL AND storage_area_id IS NULL "
            "AND check_compartment_id IS NOT NULL)",
            name="one_target",
        ),
    )


class InventoryNfcScanAction(str, enum.Enum):
    """What a logged tap did."""

    # A tag was tapped to identify an item (scanner, or a written tag's link).
    LOOKUP = "lookup"
    # An item was moved onto a storage area by tapping.
    PUT_AWAY = "put_away"
    # An item was tapped during a shelf audit (found there, or found there
    # unexpectedly). ``storage_area_id`` is the audited shelf.
    AUDIT = "audit"
    # The two below are not taps but are sightings all the same, so they share
    # this trail and its writer (``app/services/inventory_sightings.py``)
    # instead of a second store the Items Not Seen report would also read.
    #
    # The item was created or imported. Creation counts as seeing it (owner
    # decision W44-2, 2026-11-01), so a fresh import no longer heads Items Not
    # Seen as "Never". ``storage_area_id`` is where it was entered as being.
    CREATED = "created"
    # The item was scanned by barcode onto a storage area (Put away panel or a
    # contents check). Same fields as PUT_AWAY; no tag.
    BARCODE_PUT_AWAY = "barcode_put_away"


class InventoryNfcScan(Base):
    """One sighting of an item — the "last seen" trail.

    Mostly staff taps of an NFC tag; also an item's creation and a barcode
    put-away (see ``InventoryNfcScanAction``). Only taps by ``inventory.manage`` holders are written (see
    ``InventoryNfcService.record_scan``'s callers). A member opening a written
    tag from their own phone leaves no row: a tap log of everybody would be a
    record of where each member was, which is not what the quartermaster
    asked for.

    The foreign keys other than the organization's are ``SET NULL`` so the
    trail outlives an unlinked tag, a deleted storage area, or a departed
    member; only deleting the item itself takes its trail with it.
    """

    __tablename__ = "inventory_nfc_scans"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="CASCADE"),
        nullable=False,
    )
    tag_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_nfc_tags.id", ondelete="SET NULL"),
        nullable=True,
    )
    action: Mapped[InventoryNfcScanAction] = mapped_column(
        Enum(InventoryNfcScanAction, values_callable=_enum_values),
        nullable=False,
    )
    # Where the item was put (PUT_AWAY), and where it was before.
    storage_area_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("storage_areas.id", ondelete="SET NULL"),
        nullable=True,
    )
    from_storage_area_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("storage_areas.id", ondelete="SET NULL"),
        nullable=True,
    )
    scanned_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    scanned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    __table_args__ = (
        Index(
            "idx_inventory_nfc_scan_org_item_time",
            "organization_id",
            "item_id",
            "scanned_at",
        ),
    )


class InventoryNfcAuditResult(str, enum.Enum):
    """What a shelf audit found for one item."""

    # Recorded on the shelf and tapped there.
    FOUND = "found"
    # Recorded on the shelf, not tapped. Only ever listed: an audit never marks
    # an item lost, because "not tapped today" is not "gone".
    MISSING = "missing"
    # Tapped on the shelf, recorded somewhere else (or nowhere).
    UNEXPECTED = "unexpected"


class InventoryNfcAudit(Base):
    """One shelf audit: the items tapped on a storage area, compared with the
    items the system says are there.

    Stored so a quartermaster can see when a shelf was last checked and what
    was off. Names are snapshotted because an audit is a record of a moment:
    the shelf or an item may be renamed or deleted later, and the audit must
    still say what it said.
    """

    __tablename__ = "inventory_nfc_audits"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    storage_area_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("storage_areas.id", ondelete="SET NULL"), nullable=True
    )
    storage_area_name: Mapped[str] = mapped_column(String(255), nullable=False)

    expected_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    found_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    missing_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    unexpected_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    audited_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    audited_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    # Set when the quartermaster confirmed moving the unexpected items.
    applied_by: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    applied_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    # Set by an audit finished offline and sent later from the phone's queue.
    # A sync whose response was lost is retried with the same id, and the
    # unique constraint turns that retry into the audit already saved rather
    # than a second one.
    client_submission_id: Mapped[Optional[str]] = mapped_column(
        String(64), nullable=True
    )

    items: Mapped[list["InventoryNfcAuditItem"]] = relationship(
        "InventoryNfcAuditItem",
        back_populates="audit",
        cascade="all, delete-orphan",
    )

    __table_args__ = (
        Index(
            "idx_inventory_nfc_audit_org_area_time",
            "organization_id",
            "storage_area_id",
            "audited_at",
        ),
        UniqueConstraint(
            "organization_id",
            "client_submission_id",
            name="uq_inventory_nfc_audits_client_submission",
        ),
    )


class InventoryNfcAuditItem(Base):
    """One item's line in a shelf audit."""

    __tablename__ = "inventory_nfc_audit_items"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    audit_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("inventory_nfc_audits.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # Denormalized from the audit so every read is org-scoped without a join
    # (CLAUDE.md pitfall #14).
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    item_id: Mapped[Optional[str]] = mapped_column(
        String(36),
        ForeignKey("inventory_items.id", ondelete="SET NULL"),
        nullable=True,
    )
    item_name: Mapped[str] = mapped_column(String(255), nullable=False)
    result: Mapped[InventoryNfcAuditResult] = mapped_column(
        Enum(InventoryNfcAuditResult, values_callable=_enum_values),
        nullable=False,
    )
    # For an unexpected item: where the system had it when the audit ran.
    recorded_storage_area_id: Mapped[Optional[str]] = mapped_column(
        String(36), ForeignKey("storage_areas.id", ondelete="SET NULL"), nullable=True
    )
    recorded_storage_area_name: Mapped[Optional[str]] = mapped_column(
        String(255), nullable=True
    )
    # True once the confirm step moved this unexpected item onto the shelf.
    moved: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    audit: Mapped["InventoryNfcAudit"] = relationship(
        "InventoryNfcAudit", back_populates="items"
    )

    __table_args__ = (
        # An item's audit history: every shelf it was found on, or missing from.
        Index("idx_inventory_nfc_audit_item_org_item", "organization_id", "item_id"),
    )


class InventoryNfcAuditDigest(Base):
    """One "shelf audits overdue" digest sent to an organization.

    The scheduler keeps task run times in memory, so a weekly task would fire
    again after every restart. The digest runs daily instead and sends only
    when the organization's last row here is a week old, which makes "weekly"
    true across deploys.
    """

    __tablename__ = "inventory_nfc_audit_digests"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=generate_uuid)
    organization_id: Mapped[str] = mapped_column(
        String(36),
        ForeignKey("organizations.id", ondelete="CASCADE"),
        nullable=False,
    )
    sent_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    overdue_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )
    recipient_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default="0"
    )

    __table_args__ = (
        Index("idx_inventory_nfc_audit_digest_org_sent", "organization_id", "sent_at"),
    )
