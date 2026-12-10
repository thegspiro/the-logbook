"""
Apparatus Pydantic Schemas

Request and response schemas for apparatus-related endpoints.
"""

from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import Any, Dict, List, Literal, Optional, Sequence

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from app.schemas.base import UTCDateTime, UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN, MONEY_MAX, decimal_max
from app.utils.external_url import safe_external_url

# Shared config for response schemas that need camelCase serialization
_response_config = ConfigDict(
    from_attributes=True, alias_generator=to_camel, populate_by_name=True
)

# Request config for the sub-resource write schemas (operators, equipment,
# maintenance, fuel logs, types, statuses, custom fields, photos, documents,
# report configs, service providers, components, component notes). The apparatus
# pages build these bodies from the camelCase response types, and without an
# alias a create 422'd on "missing" required fields while an update silently
# dropped every multi-word key. populate_by_name keeps snake_case callers
# working; loc_by_alias=False keeps 422 field names snake_case, as they were
# before the alias. Dumps stay by field name, so the service receives snake_case
# keys — do not dump these with by_alias=True.
#
# It goes on the Create/Update classes, not the *Base classes, because the
# *Response classes inherit from the bases and Pydantic merges a parent's
# model_config into the child.
_REQUEST_CONFIG = ConfigDict(
    alias_generator=to_camel,
    populate_by_name=True,
    loc_by_alias=False,
)


# =============================================================================
# Enumerations (matching model enums)
# =============================================================================


class ApparatusCategoryEnum(str, Enum):
    FIRE = "fire"
    EMS = "ems"
    RESCUE = "rescue"
    SUPPORT = "support"
    COMMAND = "command"
    MARINE = "marine"
    AIRCRAFT = "aircraft"
    ADMIN = "admin"
    OTHER = "other"


class DefaultApparatusTypeEnum(str, Enum):
    ENGINE = "engine"
    LADDER = "ladder"
    QUINT = "quint"
    RESCUE = "rescue"
    AMBULANCE = "ambulance"
    SQUAD = "squad"
    TANKER = "tanker"
    BRUSH = "brush"
    HAZMAT = "hazmat"
    COMMAND = "command"
    UTILITY = "utility"
    BOAT = "boat"
    ATV = "atv"
    STAFF = "staff"
    RESERVE = "reserve"
    OTHER = "other"


class DefaultApparatusStatusEnum(str, Enum):
    IN_SERVICE = "in_service"
    OUT_OF_SERVICE = "out_of_service"
    IN_MAINTENANCE = "in_maintenance"
    RESERVE = "reserve"
    ON_ORDER = "on_order"
    SOLD = "sold"
    DISPOSED = "disposed"


class FuelTypeEnum(str, Enum):
    GASOLINE = "gasoline"
    DIESEL = "diesel"
    ELECTRIC = "electric"
    HYBRID = "hybrid"
    PROPANE = "propane"
    CNG = "cng"
    OTHER = "other"


class CustomFieldTypeEnum(str, Enum):
    TEXT = "text"
    NUMBER = "number"
    DECIMAL = "decimal"
    DATE = "date"
    DATETIME = "datetime"
    BOOLEAN = "boolean"
    SELECT = "select"
    MULTI_SELECT = "multi_select"
    URL = "url"
    EMAIL = "email"


class MaintenanceCategoryEnum(str, Enum):
    PREVENTIVE = "preventive"
    REPAIR = "repair"
    INSPECTION = "inspection"
    CERTIFICATION = "certification"
    FLUID = "fluid"
    CLEANING = "cleaning"
    OTHER = "other"


class MaintenanceIntervalUnitEnum(str, Enum):
    DAYS = "days"
    WEEKS = "weeks"
    MONTHS = "months"
    YEARS = "years"
    MILES = "miles"
    KILOMETERS = "kilometers"
    HOURS = "hours"


# =============================================================================
# Apparatus Type Schemas
# =============================================================================


class ApparatusTypeBase(BaseModel):
    """Base apparatus type schema"""

    name: str = Field(..., min_length=1, max_length=100, description="Display name")
    code: str = Field(..., min_length=1, max_length=50, description="Short code")
    description: Optional[str] = Field(None, description="Type description")
    category: ApparatusCategoryEnum = Field(default=ApparatusCategoryEnum.FIRE)
    icon: Optional[str] = Field(None, max_length=50, description="Icon identifier")
    color: Optional[str] = Field(None, max_length=20, description="Color code")
    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    is_active: bool = Field(default=True)


class ApparatusTypeCreate(ApparatusTypeBase):
    """Schema for creating apparatus type"""

    model_config = _REQUEST_CONFIG


class ApparatusTypeUpdate(BaseModel):
    """Schema for updating apparatus type"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    code: Optional[str] = Field(None, min_length=1, max_length=50)
    description: Optional[str] = None
    category: Optional[ApparatusCategoryEnum] = None
    icon: Optional[str] = Field(None, max_length=50)
    color: Optional[str] = Field(None, max_length=20)
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    is_active: Optional[bool] = None


class ApparatusTypeResponse(ApparatusTypeBase):
    """Schema for apparatus type response"""

    id: str
    organization_id: Optional[str] = None
    is_system: bool
    default_type: Optional[DefaultApparatusTypeEnum] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class ApparatusTypeListItem(BaseModel):
    """Schema for apparatus type list items"""

    id: str
    name: str
    code: str
    category: ApparatusCategoryEnum
    is_system: bool
    default_type: Optional[DefaultApparatusTypeEnum] = None
    icon: Optional[str] = None
    color: Optional[str] = None
    is_active: bool

    model_config = _response_config


# =============================================================================
# Apparatus Status Schemas
# =============================================================================


class ApparatusStatusBase(BaseModel):
    """Base apparatus status schema"""

    name: str = Field(..., min_length=1, max_length=100, description="Display name")
    code: str = Field(..., min_length=1, max_length=50, description="Short code")
    description: Optional[str] = Field(None, description="Status description")
    is_available: bool = Field(default=True, description="Can respond to calls")
    is_operational: bool = Field(default=True, description="Is functioning")
    requires_reason: bool = Field(
        default=False, description="Needs explanation when set"
    )
    is_archived_status: bool = Field(
        default=False, description="Marks apparatus as archived"
    )
    color: Optional[str] = Field(None, max_length=20, description="Color code")
    icon: Optional[str] = Field(None, max_length=50)
    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    is_active: bool = Field(default=True)


class ApparatusStatusCreate(ApparatusStatusBase):
    """Schema for creating apparatus status"""

    model_config = _REQUEST_CONFIG


class ApparatusStatusUpdate(BaseModel):
    """Schema for updating apparatus status"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    code: Optional[str] = Field(None, min_length=1, max_length=50)
    description: Optional[str] = None
    is_available: Optional[bool] = None
    is_operational: Optional[bool] = None
    requires_reason: Optional[bool] = None
    is_archived_status: Optional[bool] = None
    color: Optional[str] = Field(None, max_length=20)
    icon: Optional[str] = Field(None, max_length=50)
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    is_active: Optional[bool] = None


class ApparatusStatusResponse(ApparatusStatusBase):
    """Schema for apparatus status response"""

    id: str
    organization_id: Optional[str] = None
    is_system: bool
    default_status: Optional[DefaultApparatusStatusEnum] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class ApparatusStatusListItem(BaseModel):
    """Schema for apparatus status list items"""

    id: str
    name: str
    code: str
    is_system: bool
    default_status: Optional[DefaultApparatusStatusEnum] = None
    is_available: bool
    is_operational: bool
    # The edit form asks for a reason when this is set; without it in the list
    # the form could not tell Out of Service from In Service.
    requires_reason: bool = False
    is_archived_status: bool
    color: Optional[str] = None
    icon: Optional[str] = None
    is_active: bool

    model_config = _response_config


# =============================================================================
# EVOC Level List Item (must be before Apparatus schemas that reference it)
# =============================================================================


class EvocLevelListItem(BaseModel):
    """Lightweight EVOC level for embedding in other responses"""

    id: str
    level_number: int
    name: str
    code: str

    model_config = _response_config


# =============================================================================
# Main Apparatus Schemas
# =============================================================================


class ApparatusBase(BaseModel):
    """Base apparatus schema"""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    # Identification
    unit_number: str = Field(
        ..., min_length=1, max_length=50, description="Department unit number"
    )
    name: Optional[str] = Field(
        None, max_length=200, description="Optional friendly name"
    )
    vin: Optional[str] = Field(
        None, max_length=17, description="Vehicle Identification Number"
    )
    license_plate: Optional[str] = Field(None, max_length=20)
    license_state: Optional[str] = Field(None, max_length=50)
    radio_id: Optional[str] = Field(None, max_length=50, description="Radio call sign")
    asset_tag: Optional[str] = Field(
        None, max_length=50, description="Internal asset tracking number"
    )

    # Type and Status
    apparatus_type_id: str = Field(..., description="Apparatus type ID")
    status_id: str = Field(..., description="Status ID")
    status_reason: Optional[str] = Field(None, description="Reason for current status")

    # Vehicle Specifications
    year: Optional[int] = Field(None, ge=1900, le=2100)
    make: Optional[str] = Field(None, max_length=100)
    model: Optional[str] = Field(None, max_length=100)
    body_manufacturer: Optional[str] = Field(None, max_length=100)
    color: Optional[str] = Field(None, max_length=50)

    # Fuel
    fuel_type: Optional[FuelTypeEnum] = Field(None)
    fuel_capacity_gallons: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    # Capacity
    seating_capacity: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    gvwr: Optional[int] = Field(
        None, ge=0, description="Gross Vehicle Weight Rating (lbs)", le=INT32_MAX
    )

    # Staffing
    min_staffing: int = Field(
        default=1, ge=1, le=50, description="Minimum staffing level for this apparatus"
    )
    crew_positions: Optional[List[str]] = Field(
        None,
        max_length=50,
        description="Ordered riding positions/seats available on this apparatus",
    )

    @field_validator("crew_positions")
    @classmethod
    def normalize_crew_positions(cls, positions: Optional[List[str]]):
        if positions is None:
            return None
        normalized = [position.strip().lower() for position in positions]
        if any(not position or len(position) > 50 for position in normalized):
            raise ValueError("crew positions must be between 1 and 50 characters")
        return normalized

    # EVOC
    required_evoc_level_id: Optional[str] = Field(
        None, description="EVOC level required to drive this apparatus"
    )

    # Fire/EMS Specifications
    pump_capacity_gpm: Optional[int] = Field(
        None, ge=0, description="Pump capacity in GPM", le=INT32_MAX
    )
    tank_capacity_gallons: Optional[int] = Field(
        None, ge=0, description="Water tank capacity", le=INT32_MAX
    )
    foam_capacity_gallons: Optional[int] = Field(
        None, ge=0, description="Foam tank capacity", le=INT32_MAX
    )
    ladder_length_feet: Optional[int] = Field(
        None, ge=0, description="Aerial ladder length", le=INT32_MAX
    )

    # Location
    primary_station_id: Optional[str] = Field(
        None, description="Primary station location ID"
    )
    current_location_id: Optional[str] = Field(None, description="Current location ID")

    # Usage Tracking
    current_mileage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    current_hours: Optional[Decimal] = Field(
        None, ge=0, description="Engine hours", le=MONEY_MAX
    )

    # Purchase Information
    purchase_date: Optional[date] = None
    purchase_price: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    purchase_vendor: Optional[str] = Field(None, max_length=200)
    purchase_order_number: Optional[str] = Field(None, max_length=100)
    in_service_date: Optional[date] = None

    # Financing
    is_financed: bool = Field(default=False)
    financing_company: Optional[str] = Field(None, max_length=200)
    financing_end_date: Optional[date] = None
    monthly_payment: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    # Value Tracking
    original_value: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    current_value: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    depreciation_method: Optional[str] = Field(None, max_length=50)
    depreciation_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    salvage_value: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))

    # Warranty
    warranty_expiration: Optional[date] = None
    extended_warranty_expiration: Optional[date] = None
    warranty_provider: Optional[str] = Field(None, max_length=200)
    warranty_notes: Optional[str] = None

    # Insurance
    insurance_policy_number: Optional[str] = Field(None, max_length=100)
    insurance_provider: Optional[str] = Field(None, max_length=200)
    insurance_expiration: Optional[date] = None

    # Registration
    registration_expiration: Optional[date] = None
    inspection_expiration: Optional[date] = None

    # NFPA
    nfpa_tracking_enabled: bool = Field(default=False)

    # Custom Fields
    custom_field_values: Optional[Dict[str, Any]] = Field(default_factory=dict)

    # Notes
    description: Optional[str] = None
    notes: Optional[str] = None


class ApparatusCreate(ApparatusBase):
    """Schema for creating apparatus"""


class ApparatusUpdate(BaseModel):
    """Schema for updating apparatus"""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    # Identification
    unit_number: Optional[str] = Field(None, min_length=1, max_length=50)
    name: Optional[str] = Field(None, max_length=200)
    vin: Optional[str] = Field(None, max_length=17)
    license_plate: Optional[str] = Field(None, max_length=20)
    license_state: Optional[str] = Field(None, max_length=50)
    radio_id: Optional[str] = Field(None, max_length=50)
    asset_tag: Optional[str] = Field(None, max_length=50)

    # Type and Status
    apparatus_type_id: Optional[str] = None
    status_id: Optional[str] = None
    status_reason: Optional[str] = None

    # Vehicle Specifications
    year: Optional[int] = Field(None, ge=1900, le=2100)
    make: Optional[str] = Field(None, max_length=100)
    model: Optional[str] = Field(None, max_length=100)
    body_manufacturer: Optional[str] = Field(None, max_length=100)
    color: Optional[str] = Field(None, max_length=50)

    # Fuel
    fuel_type: Optional[FuelTypeEnum] = None
    fuel_capacity_gallons: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    # Capacity
    seating_capacity: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    gvwr: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    # Staffing
    min_staffing: Optional[int] = Field(None, ge=1, le=50)
    crew_positions: Optional[List[str]] = Field(None, max_length=50)

    @field_validator("crew_positions")
    @classmethod
    def normalize_crew_positions(cls, positions: Optional[List[str]]):
        if positions is None:
            return None
        normalized = [position.strip().lower() for position in positions]
        if any(not position or len(position) > 50 for position in normalized):
            raise ValueError("crew positions must be between 1 and 50 characters")
        return normalized

    # EVOC
    required_evoc_level_id: Optional[str] = None

    # Fire/EMS Specifications
    pump_capacity_gpm: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    tank_capacity_gallons: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    foam_capacity_gallons: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    ladder_length_feet: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    # Location
    primary_station_id: Optional[str] = None
    current_location_id: Optional[str] = None

    # Usage Tracking
    current_mileage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    current_hours: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    # Purchase Information
    purchase_date: Optional[date] = None
    purchase_price: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    purchase_vendor: Optional[str] = Field(None, max_length=200)
    purchase_order_number: Optional[str] = Field(None, max_length=100)
    in_service_date: Optional[date] = None

    # Financing
    is_financed: Optional[bool] = None
    financing_company: Optional[str] = Field(None, max_length=200)
    financing_end_date: Optional[date] = None
    monthly_payment: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    # Value Tracking
    original_value: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    current_value: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    depreciation_method: Optional[str] = Field(None, max_length=50)
    depreciation_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    salvage_value: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))

    # Warranty
    warranty_expiration: Optional[date] = None
    extended_warranty_expiration: Optional[date] = None
    warranty_provider: Optional[str] = Field(None, max_length=200)
    warranty_notes: Optional[str] = None

    # Insurance
    insurance_policy_number: Optional[str] = Field(None, max_length=100)
    insurance_provider: Optional[str] = Field(None, max_length=200)
    insurance_expiration: Optional[date] = None

    # Registration
    registration_expiration: Optional[date] = None
    inspection_expiration: Optional[date] = None

    # NFPA
    nfpa_tracking_enabled: Optional[bool] = None

    # Custom Fields
    custom_field_values: Optional[Dict[str, Any]] = None

    # Notes
    description: Optional[str] = None
    notes: Optional[str] = None


class ApparatusResponse(ApparatusBase):
    """Schema for apparatus response"""

    id: str
    organization_id: str

    # Status change tracking
    status_changed_at: Optional[datetime] = None
    status_changed_by: Optional[str] = None

    # Usage tracking timestamps
    mileage_updated_at: Optional[datetime] = None
    hours_updated_at: Optional[datetime] = None
    value_updated_at: Optional[datetime] = None

    # Deficiency tracking
    has_deficiency: bool = False
    deficiency_since: Optional[datetime] = None

    # Archive info
    is_archived: bool
    archived_at: Optional[datetime] = None
    archived_by: Optional[str] = None

    # Sale/Disposal info
    sold_date: Optional[date] = None
    sold_price: Optional[Decimal] = None
    sold_to: Optional[str] = None
    sold_to_contact: Optional[str] = None
    disposal_date: Optional[date] = None
    disposal_method: Optional[str] = None
    disposal_reason: Optional[str] = None
    disposal_notes: Optional[str] = None

    # Metadata
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    # Nested relationships (optional, populated when needed)
    apparatus_type: Optional[ApparatusTypeListItem] = None
    status_record: Optional[ApparatusStatusListItem] = None
    required_evoc_level: Optional[EvocLevelListItem] = None

    model_config = _response_config


class ApparatusListItem(BaseModel):
    """Schema for apparatus list items"""

    id: str
    unit_number: str
    name: Optional[str] = None
    year: Optional[int] = None
    make: Optional[str] = None
    model: Optional[str] = None
    apparatus_type_id: str
    status_id: str
    primary_station_id: Optional[str] = None
    current_mileage: Optional[int] = None
    current_hours: Optional[Decimal] = None
    min_staffing: int = 1
    is_archived: bool
    has_deficiency: bool = False
    deficiency_since: Optional[datetime] = None
    required_evoc_level_id: Optional[str] = None

    # Nested type and status info
    apparatus_type: Optional[ApparatusTypeListItem] = None
    status_record: Optional[ApparatusStatusListItem] = None
    required_evoc_level: Optional[EvocLevelListItem] = None

    model_config = _response_config


class ApparatusStatusChange(BaseModel):
    """Schema for changing apparatus status"""

    # The frontend types are camelCase and `createApiClient` performs no key
    # transformation, so a request schema without this rejects everything the
    # UI sends. `populate_by_name` keeps the snake_case form valid too, so no
    # existing caller breaks.
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    status_id: str = Field(..., description="New status ID")
    reason: Optional[str] = Field(None, description="Reason for status change")
    current_mileage: Optional[int] = Field(
        None, ge=0, description="Current mileage at time of change", le=INT32_MAX
    )
    current_hours: Optional[Decimal] = Field(
        None, ge=0, description="Current hours at time of change", le=MONEY_MAX
    )


class ApparatusArchive(BaseModel):
    """Schema for archiving apparatus"""

    # See ApparatusStatusChange above: camelCase in, snake_case still accepted.
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    disposal_method: str = Field(
        ..., description="Method of disposal (sold, traded, donated, scrapped)"
    )
    disposal_reason: Optional[str] = Field(None, description="Reason for disposal")
    disposal_date: Optional[date] = Field(None, description="Date of disposal")
    disposal_notes: Optional[str] = Field(None, description="Additional notes")

    # For sold apparatus
    sold_date: Optional[date] = None
    sold_price: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    sold_to: Optional[str] = Field(None, max_length=200, description="Buyer name")
    sold_to_contact: Optional[str] = Field(
        None, max_length=200, description="Buyer contact info"
    )


# =============================================================================
# Apparatus Custom Field Schemas
# =============================================================================


class CustomFieldOption(BaseModel):
    """Option for SELECT and MULTI_SELECT fields"""

    value: str
    label: str


class ApparatusCustomFieldBase(BaseModel):
    """Base custom field schema"""

    name: str = Field(..., min_length=1, max_length=100, description="Display name")
    field_key: str = Field(..., min_length=1, max_length=100, description="Unique key")
    description: Optional[str] = None
    field_type: CustomFieldTypeEnum = Field(default=CustomFieldTypeEnum.TEXT)

    is_required: bool = Field(default=False)
    default_value: Optional[str] = None
    placeholder: Optional[str] = Field(None, max_length=200)

    options: Optional[List[CustomFieldOption]] = None

    min_value: Optional[Decimal] = Field(
        None, ge=-decimal_max(20, 6), le=decimal_max(20, 6)
    )
    max_value: Optional[Decimal] = Field(
        None, ge=-decimal_max(20, 6), le=decimal_max(20, 6)
    )
    min_length: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    max_length: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    regex_pattern: Optional[str] = Field(None, max_length=500)

    applies_to_types: Optional[List[str]] = None

    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    show_in_list: bool = Field(default=False)
    show_in_detail: bool = Field(default=True)
    is_active: bool = Field(default=True)


class ApparatusCustomFieldCreate(ApparatusCustomFieldBase):
    """Schema for creating custom field"""

    model_config = _REQUEST_CONFIG


class ApparatusCustomFieldUpdate(BaseModel):
    """Schema for updating custom field"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    field_key: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = None
    field_type: Optional[CustomFieldTypeEnum] = None

    is_required: Optional[bool] = None
    default_value: Optional[str] = None
    placeholder: Optional[str] = Field(None, max_length=200)

    options: Optional[List[CustomFieldOption]] = None

    min_value: Optional[Decimal] = Field(
        None, ge=-decimal_max(20, 6), le=decimal_max(20, 6)
    )
    max_value: Optional[Decimal] = Field(
        None, ge=-decimal_max(20, 6), le=decimal_max(20, 6)
    )
    min_length: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    max_length: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    regex_pattern: Optional[str] = Field(None, max_length=500)

    applies_to_types: Optional[List[str]] = None

    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    show_in_list: Optional[bool] = None
    show_in_detail: Optional[bool] = None
    is_active: Optional[bool] = None


class ApparatusCustomFieldResponse(ApparatusCustomFieldBase):
    """Schema for custom field response"""

    id: str
    organization_id: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Apparatus Maintenance Type Schemas
# =============================================================================


class ApparatusMaintenanceTypeBase(BaseModel):
    """Base maintenance type schema"""

    name: str = Field(..., min_length=1, max_length=100)
    code: str = Field(..., min_length=1, max_length=50)
    description: Optional[str] = None
    category: MaintenanceCategoryEnum = Field(
        default=MaintenanceCategoryEnum.PREVENTIVE
    )

    default_interval_value: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    default_interval_unit: Optional[MaintenanceIntervalUnitEnum] = None
    default_interval_miles: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    default_interval_hours: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    is_nfpa_required: bool = Field(default=False)
    nfpa_reference: Optional[str] = Field(None, max_length=100)

    applies_to_types: Optional[List[str]] = None
    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    is_active: bool = Field(default=True)


class ApparatusMaintenanceTypeCreate(ApparatusMaintenanceTypeBase):
    """Schema for creating maintenance type"""

    model_config = _REQUEST_CONFIG


class ApparatusMaintenanceTypeUpdate(BaseModel):
    """Schema for updating maintenance type"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    code: Optional[str] = Field(None, min_length=1, max_length=50)
    description: Optional[str] = None
    category: Optional[MaintenanceCategoryEnum] = None

    default_interval_value: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    default_interval_unit: Optional[MaintenanceIntervalUnitEnum] = None
    default_interval_miles: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    default_interval_hours: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    is_nfpa_required: Optional[bool] = None
    nfpa_reference: Optional[str] = Field(None, max_length=100)

    applies_to_types: Optional[List[str]] = None
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    is_active: Optional[bool] = None


class ApparatusMaintenanceTypeResponse(ApparatusMaintenanceTypeBase):
    """Schema for maintenance type response"""

    id: str
    organization_id: Optional[str] = None
    is_system: bool
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Shared Attachment Schema
# =============================================================================


class FileAttachment(BaseModel):
    """Attachment reference for files (photos, PDFs, email exports, etc.)"""

    file_path: str
    file_name: str
    mime_type: Optional[str] = None


class FileAttachmentInput(FileAttachment):
    """FileAttachment as a request body takes it: camelCase or snake_case.

    A separate class rather than the config on FileAttachment itself, because
    the response schemas embed FileAttachment and FastAPI serializes responses
    by alias — aliasing it would rename ``file_path`` to ``filePath`` inside
    every stored attachment a response returns.
    """

    model_config = _REQUEST_CONFIG


# =============================================================================
# Apparatus Maintenance Record Schemas
# =============================================================================


class ApparatusMaintenanceBase(BaseModel):
    """Base maintenance record schema"""

    apparatus_id: str = Field(..., description="Apparatus ID")
    maintenance_type_id: str = Field(..., description="Maintenance type ID")
    component_id: Optional[str] = Field(
        None, description="Component this maintenance targets"
    )
    service_provider_id: Optional[str] = Field(
        None, description="Service provider who performed the work"
    )

    scheduled_date: Optional[date] = None
    due_date: Optional[date] = None
    completed_date: Optional[date] = None
    performed_by: Optional[str] = Field(
        None, max_length=200, description="External vendor/person"
    )

    description: Optional[str] = None
    work_performed: Optional[str] = None
    findings: Optional[str] = None

    mileage_at_service: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    hours_at_service: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    vendor: Optional[str] = Field(None, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)

    next_due_date: Optional[date] = None
    next_due_mileage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    next_due_hours: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    notes: Optional[str] = None

    # Attachments (photos, invoices, email chains, etc.). A Sequence rather than
    # a List so the Create schema can narrow it to FileAttachmentInput.
    attachments: Optional[Sequence[FileAttachment]] = None


class ApparatusMaintenanceCreate(ApparatusMaintenanceBase):
    """Schema for creating maintenance record"""

    model_config = _REQUEST_CONFIG

    attachments: Optional[List[FileAttachmentInput]] = None

    is_completed: bool = Field(default=False)

    # Historic entry support — for back-dating records entered during onboarding
    is_historic: bool = Field(
        default=False,
        description="True when entering a past repair that happened before system adoption",
    )
    occurred_date: Optional[date] = Field(
        None,
        description="Actual date the work was performed (required when is_historic=True)",
    )
    historic_source: Optional[str] = Field(
        None,
        max_length=200,
        description='Where the data came from, e.g. "Paper logbook", "Vendor invoice"',
    )


class ApparatusMaintenanceUpdate(BaseModel):
    """Schema for updating maintenance record"""

    model_config = _REQUEST_CONFIG

    maintenance_type_id: Optional[str] = None
    component_id: Optional[str] = None
    service_provider_id: Optional[str] = None

    scheduled_date: Optional[date] = None
    due_date: Optional[date] = None
    completed_date: Optional[date] = None
    performed_by: Optional[str] = Field(None, max_length=200)

    is_completed: Optional[bool] = None

    description: Optional[str] = None
    work_performed: Optional[str] = None
    findings: Optional[str] = None

    mileage_at_service: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    hours_at_service: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    vendor: Optional[str] = Field(None, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)

    next_due_date: Optional[date] = None
    next_due_mileage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    next_due_hours: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    notes: Optional[str] = None

    # Attachments
    attachments: Optional[List[FileAttachmentInput]] = None

    # Historic fields (allow correction after creation)
    occurred_date: Optional[date] = None
    historic_source: Optional[str] = Field(None, max_length=200)


class ApparatusMaintenanceResponse(ApparatusMaintenanceBase):
    """Schema for maintenance record response"""

    id: str
    organization_id: str
    is_completed: bool
    is_overdue: bool
    completed_by: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    # Historic entry info
    is_historic: bool = False
    occurred_date: Optional[date] = None
    historic_source: Optional[str] = None

    # Nested info
    maintenance_type: Optional[ApparatusMaintenanceTypeResponse] = None

    model_config = _response_config


# =============================================================================
# Apparatus Fuel Log Schemas
# =============================================================================


class ApparatusFuelLogBase(BaseModel):
    """Base fuel log schema"""

    apparatus_id: str = Field(..., description="Apparatus ID")
    fuel_date: UTCDateTime
    fuel_type: FuelTypeEnum
    gallons: Decimal = Field(..., gt=0, le=decimal_max(10, 3))
    price_per_gallon: Optional[Decimal] = Field(None, ge=0, le=decimal_max(6, 3))
    total_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    mileage_at_fill: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    hours_at_fill: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    is_full_tank: bool = Field(default=True)
    station_name: Optional[str] = Field(None, max_length=200)
    station_address: Optional[str] = None

    notes: Optional[str] = None


class ApparatusFuelLogCreate(ApparatusFuelLogBase):
    """Schema for creating fuel log"""

    model_config = _REQUEST_CONFIG


class ApparatusFuelLogResponse(ApparatusFuelLogBase):
    """Schema for fuel log response"""

    id: str
    organization_id: str
    recorded_by: Optional[str] = None
    created_at: datetime

    model_config = _response_config


# =============================================================================
# EVOC Level Schemas
# =============================================================================


class EvocLevelBase(BaseModel):
    """Base EVOC level schema"""

    # Accept camelCase like every other write schema in this module. Without
    # it the request models took snake_case only while the responses came back
    # camelCase, so any client round-tripping a level 422'd on level_number —
    # latent until the EVOC admin screen became the first caller.
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    level_number: int = Field(..., ge=1, le=10, description="EVOC level number")
    name: str = Field(..., min_length=1, max_length=100)
    code: str = Field(..., min_length=1, max_length=50)
    description: Optional[str] = None
    is_cumulative: bool = Field(
        default=True,
        description="When True, holding this level grants all lower-numbered levels",
    )
    training_program_id: Optional[str] = Field(
        None, description="Training program that certifies this level"
    )
    sort_order: int = Field(default=0, ge=INT32_MIN, le=INT32_MAX)
    is_active: bool = Field(default=True)


class EvocLevelCreate(EvocLevelBase):
    """Schema for creating an EVOC level"""


class EvocLevelUpdate(BaseModel):
    """Schema for updating an EVOC level"""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    level_number: Optional[int] = Field(None, ge=1, le=10)
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    code: Optional[str] = Field(None, min_length=1, max_length=50)
    description: Optional[str] = None
    is_cumulative: Optional[bool] = None
    training_program_id: Optional[str] = None
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    is_active: Optional[bool] = None


class EvocLevelResponse(EvocLevelBase):
    """Schema for EVOC level response"""

    id: str
    organization_id: Optional[str] = None
    is_system: bool = False
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Driver Qualification Exception Schemas
# =============================================================================


class DriverExceptionReasonValue(str, Enum):
    """Why the EVOC requirement is being waived (mirrors the model enum)."""

    PARADE = "parade"
    SPECIAL_EVENT = "special_event"
    NON_EMERGENCY_TRANSPORT = "non_emergency_transport"
    MUTUAL_AID = "mutual_aid"
    OTHER = "other"


class DriverExceptionCreate(BaseModel):
    """Request a chief-approved exception to the EVOC driving requirement."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    user_id: str = Field(..., description="Member the exception is for")
    apparatus_id: Optional[str] = Field(
        None, description="Specific apparatus, or null for any"
    )
    # Typed, not a free string: an unsupported value used to travel all the
    # way to the MySQL ENUM column and fail at commit as a 500, when it is
    # plain bad input that deserves a 422.
    reason: DriverExceptionReasonValue = Field(
        default=DriverExceptionReasonValue.PARADE,
        description="parade, special_event, non_emergency_transport, "
        "mutual_aid, or other",
    )
    justification: str = Field(..., min_length=1, max_length=2000)
    restrictions: Optional[str] = Field(
        None,
        max_length=1000,
        description="Operating limits, e.g. 'parade route only, no emergency "
        "response'",
    )
    valid_from: date
    valid_until: date

    @model_validator(mode="after")
    def check_dates(self):
        if self.valid_until < self.valid_from:
            raise ValueError("The end date cannot be before the start date")
        return self


class DriverExceptionApprover(BaseModel):
    """Someone who can approve a driver exception, so a blocked officer knows
    who to call. Names and ranks only — contact details stay behind the
    directory's visibility settings."""

    user_id: str
    user_name: str
    rank: Optional[str] = None

    model_config = _response_config


class DriverExceptionReview(BaseModel):
    """Approve or deny a pending exception request."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    approve: bool
    review_notes: Optional[str] = Field(None, max_length=2000)


class DriverExceptionRevoke(BaseModel):
    """Withdraw an approved exception before its end date."""

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)

    review_notes: Optional[str] = Field(None, max_length=2000)


class DriverExceptionResponse(BaseModel):
    """An exception request with the names needed to review it."""

    id: str
    organization_id: str
    user_id: str
    user_name: Optional[str] = None
    apparatus_id: Optional[str] = None
    apparatus_unit_number: Optional[str] = None
    reason: str
    justification: str
    restrictions: Optional[str] = None
    valid_from: date
    valid_until: date
    status: str
    requested_by: Optional[str] = None
    requested_by_name: Optional[str] = None
    requested_at: Optional[datetime] = None
    reviewed_by: Optional[str] = None
    reviewed_by_name: Optional[str] = None
    reviewed_at: Optional[datetime] = None
    review_notes: Optional[str] = None

    model_config = _response_config


# =============================================================================
# Apparatus Operator Schemas
# =============================================================================


class OperatorRestriction(BaseModel):
    """Restriction detail for operators"""

    type: str = Field(
        ..., description="Restriction type (e.g., 'weather', 'event', 'time')"
    )
    description: str = Field(..., description="Restriction description")
    is_active: bool = Field(default=True)


class OperatorRestrictionInput(OperatorRestriction):
    """OperatorRestriction as a request body takes it (see FileAttachmentInput
    for why this is a subclass rather than config on the response model)."""

    model_config = _REQUEST_CONFIG


class ApparatusOperatorBase(BaseModel):
    """Base operator schema"""

    apparatus_id: str = Field(..., description="Apparatus ID")
    user_id: str = Field(..., description="User ID")

    evoc_level_id: Optional[str] = Field(
        None, description="EVOC certification level achieved"
    )

    is_certified: bool = Field(default=True)
    certification_date: Optional[date] = None
    certification_expiration: Optional[date] = None

    license_type_required: Optional[str] = Field(None, max_length=50)
    license_verified: bool = Field(default=False)
    license_verified_date: Optional[date] = None

    has_restrictions: bool = Field(default=False)
    restrictions: Optional[Sequence[OperatorRestriction]] = None
    restriction_notes: Optional[str] = None

    is_active: bool = Field(default=True)
    notes: Optional[str] = None


class ApparatusOperatorCreate(ApparatusOperatorBase):
    """Schema for creating operator"""

    model_config = _REQUEST_CONFIG

    restrictions: Optional[List[OperatorRestrictionInput]] = None


class ApparatusOperatorUpdate(BaseModel):
    """Schema for updating operator"""

    model_config = _REQUEST_CONFIG

    evoc_level_id: Optional[str] = None

    is_certified: Optional[bool] = None
    certification_date: Optional[date] = None
    certification_expiration: Optional[date] = None

    license_type_required: Optional[str] = Field(None, max_length=50)
    license_verified: Optional[bool] = None
    license_verified_date: Optional[date] = None

    has_restrictions: Optional[bool] = None
    restrictions: Optional[List[OperatorRestrictionInput]] = None
    restriction_notes: Optional[str] = None

    is_active: Optional[bool] = None
    notes: Optional[str] = None


class ApparatusOperatorResponse(ApparatusOperatorBase):
    """Schema for operator response"""

    id: str
    organization_id: str
    certified_by: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    evoc_level: Optional[EvocLevelListItem] = None

    # The operator's name, so the roster can label a row with a person rather
    # than the user id. `user` has always been eager-loaded for this response
    # but never projected, which left the Operators tab listing raw UUIDs.
    user_name: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def name_from_user(cls, data: Any) -> Any:
        # The relationship is not a field on this schema, so it is unreachable
        # from a field validator — the name has to be lifted off the ORM
        # object before field validation runs. Left as None when `user` was
        # not eager-loaded, rather than lazy-loading it on an async session.
        if isinstance(data, dict):
            if not data.get("user_name"):
                user = data.get("user")
                if user is not None:
                    data["user_name"] = getattr(user, "display_name", None)
            return data
        if getattr(data, "user_name", None):
            return data
        user = data.__dict__.get("user") if hasattr(data, "__dict__") else None
        if user is not None:
            return {
                **{
                    field: getattr(data, field, None)
                    for field in cls.model_fields
                    if field != "user_name"
                },
                "user_name": getattr(user, "display_name", None),
            }
        return data

    model_config = _response_config


# =============================================================================
# Apparatus Equipment Schemas
# =============================================================================


class ApparatusEquipmentBase(BaseModel):
    """Base equipment schema"""

    apparatus_id: str = Field(..., description="Apparatus ID")
    inventory_item_id: Optional[str] = Field(None, description="Link to inventory item")

    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    quantity: int = Field(default=1, ge=1, le=INT32_MAX)

    location_on_apparatus: Optional[str] = Field(None, max_length=200)

    is_mounted: bool = Field(default=False, description="Permanently mounted")
    is_required: bool = Field(default=False, description="Required on apparatus")

    serial_number: Optional[str] = Field(None, max_length=100)
    asset_tag: Optional[str] = Field(None, max_length=50)

    is_present: bool = Field(default=True, description="Currently on apparatus")
    notes: Optional[str] = None


class ApparatusEquipmentCreate(ApparatusEquipmentBase):
    """Schema for creating equipment"""

    model_config = _REQUEST_CONFIG


class ApparatusEquipmentUpdate(BaseModel):
    """Schema for updating equipment"""

    model_config = _REQUEST_CONFIG

    inventory_item_id: Optional[str] = None

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    quantity: Optional[int] = Field(None, ge=1, le=INT32_MAX)

    location_on_apparatus: Optional[str] = Field(None, max_length=200)

    is_mounted: Optional[bool] = None
    is_required: Optional[bool] = None

    serial_number: Optional[str] = Field(None, max_length=100)
    asset_tag: Optional[str] = Field(None, max_length=50)

    is_present: Optional[bool] = None
    notes: Optional[str] = None


class ApparatusEquipmentResponse(ApparatusEquipmentBase):
    """Schema for equipment response"""

    id: str
    organization_id: str
    assigned_by: Optional[str] = None
    assigned_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Apparatus Photo Schemas
# =============================================================================


class ApparatusPhotoBase(BaseModel):
    """Base photo schema"""

    title: Optional[str] = Field(None, max_length=200)
    description: Optional[str] = None
    taken_at: Optional[UTCDateTime] = None
    photo_type: Optional[str] = Field(
        None, max_length=50, description="exterior, interior, damage, detail"
    )
    is_primary: bool = Field(default=False)


class ApparatusPhotoCreate(ApparatusPhotoBase):
    """Schema for creating photo"""

    model_config = _REQUEST_CONFIG

    apparatus_id: str = Field(..., description="Apparatus ID")
    file_path: str = Field(..., description="Path in storage system")
    file_name: str = Field(..., max_length=255)
    file_size: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    mime_type: Optional[str] = Field(None, max_length=100)


class ApparatusPhotoResponse(ApparatusPhotoBase):
    """Schema for photo response"""

    id: str
    organization_id: str
    apparatus_id: str
    file_path: str
    file_name: str
    file_size: Optional[int] = None
    mime_type: Optional[str] = None
    uploaded_by: Optional[str] = None
    uploaded_at: datetime

    document_id: Optional[str] = None
    file_url: Optional[str] = None

    model_config = _response_config

    @model_validator(mode="after")
    def _set_file_url(self):
        """Where a browser opens the file.

        A stored file is served by the apparatus endpoint, behind the
        Apparatus folder's rights. A row from before uploads existed carries
        a typed link; only an HTTP(S) one is passed on, so a stored
        ``javascript:`` value never reaches an ``href`` or ``src``.
        """
        if self.document_id:
            self.file_url = (
                f"/api/v1/apparatus/{self.apparatus_id}/photos/{self.id}/file"
            )
        else:
            self.file_url = safe_external_url(self.file_path)
        return self


# =============================================================================
# Apparatus Document Schemas
# =============================================================================


class ApparatusDocumentBase(BaseModel):
    """Base document schema"""

    title: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    document_type: str = Field(
        ...,
        max_length=50,
        description="title, registration, insurance, manual, inspection",
    )
    expiration_date: Optional[date] = None
    document_date: Optional[date] = None


class ApparatusDocumentCreate(ApparatusDocumentBase):
    """Schema for creating document"""

    model_config = _REQUEST_CONFIG

    apparatus_id: str = Field(..., description="Apparatus ID")
    file_path: str = Field(..., description="Path in storage system")
    file_name: str = Field(..., max_length=255)
    file_size: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    mime_type: Optional[str] = Field(None, max_length=100)


class ApparatusDocumentResponse(ApparatusDocumentBase):
    """Schema for document response"""

    id: str
    organization_id: str
    apparatus_id: str
    file_path: str
    file_name: str
    file_size: Optional[int] = None
    mime_type: Optional[str] = None
    uploaded_by: Optional[str] = None
    uploaded_at: datetime

    document_id: Optional[str] = None
    file_url: Optional[str] = None

    model_config = _response_config

    @model_validator(mode="after")
    def _set_file_url(self):
        """Where a browser opens the file.

        A stored file is served by the apparatus endpoint, behind the
        Apparatus folder's rights. A row from before uploads existed carries
        a typed link; only an HTTP(S) one is passed on, so a stored
        ``javascript:`` value never reaches an ``href`` or ``src``.
        """
        if self.document_id:
            self.file_url = (
                f"/api/v1/apparatus/{self.apparatus_id}/documents/{self.id}/file"
            )
        else:
            self.file_url = safe_external_url(self.file_path)
        return self


# =============================================================================
# List/Filter Schemas
# =============================================================================


class ApparatusListFilters(BaseModel):
    """Filters for apparatus list"""

    apparatus_type_id: Optional[str] = None
    status_id: Optional[str] = None
    primary_station_id: Optional[str] = None
    is_archived: Optional[bool] = None
    year_min: Optional[int] = None
    year_max: Optional[int] = None
    make: Optional[str] = None
    search: Optional[str] = None  # Search in unit_number, name, vin
    # The dashboard's fleet-readiness tiles link here with these, so each
    # must select exactly the rows its tile counted (dashboard.py).
    service_status: Optional[Literal["unavailable"]] = None
    has_deficiency: Optional[bool] = None
    inspection: Optional[Literal["overdue"]] = None


class PaginatedApparatusList(BaseModel):
    """Paginated apparatus list response"""

    items: List[ApparatusListItem]
    total: int
    page: int
    page_size: int
    total_pages: int

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# =============================================================================
# Summary/Dashboard Schemas
# =============================================================================


class ApparatusFleetSummary(BaseModel):
    """Fleet summary for dashboard"""

    total_apparatus: int
    in_service_count: int
    out_of_service_count: int
    in_maintenance_count: int
    reserve_count: int
    archived_count: int

    # By type
    by_type: Dict[str, int]

    # Upcoming maintenance
    maintenance_due_soon: int  # Due within 30 days
    maintenance_overdue: int

    # Expiring items
    registrations_expiring_soon: int  # Within 30 days
    inspections_expiring_soon: int
    insurance_expiring_soon: int

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ApparatusMaintenanceDue(BaseModel):
    """Maintenance due item"""

    id: str
    apparatus_id: str
    apparatus_unit_number: str
    maintenance_type_name: str
    due_date: Optional[date] = None
    due_mileage: Optional[int] = None
    due_hours: Optional[Decimal] = None
    is_overdue: bool

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


# =============================================================================
# NFPA Compliance Schemas
# =============================================================================


class ComplianceStatusEnum(str, Enum):
    COMPLIANT = "compliant"
    NON_COMPLIANT = "non_compliant"
    PENDING = "pending"
    EXEMPT = "exempt"


class ApparatusNFPAComplianceBase(BaseModel):
    """Base NFPA compliance schema"""

    apparatus_id: str = Field(..., description="Apparatus ID")
    standard_code: str = Field(
        ...,
        min_length=1,
        max_length=50,
        description="NFPA standard code (e.g., 'NFPA 1911')",
    )
    section_reference: str = Field(
        ...,
        min_length=1,
        max_length=100,
        description="Section reference (e.g., 'Section 5.2.1')",
    )
    requirement_description: str = Field(
        ..., min_length=1, description="Description of the requirement"
    )
    is_compliant: bool = Field(default=False)
    compliance_status: ComplianceStatusEnum = Field(
        default=ComplianceStatusEnum.PENDING
    )
    last_checked_date: Optional[date] = None
    next_due_date: Optional[date] = None
    notes: Optional[str] = None
    exemption_reason: Optional[str] = None


class ApparatusNFPAComplianceCreate(ApparatusNFPAComplianceBase):
    """Schema for creating NFPA compliance record"""

    # The apparatus screens send camelCase, as for maintenance records;
    # populate_by_name keeps snake_case callers working.
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ApparatusNFPAComplianceUpdate(BaseModel):
    """Schema for updating NFPA compliance record"""

    standard_code: Optional[str] = Field(None, min_length=1, max_length=50)
    section_reference: Optional[str] = Field(None, min_length=1, max_length=100)
    requirement_description: Optional[str] = None
    is_compliant: Optional[bool] = None
    compliance_status: Optional[ComplianceStatusEnum] = None
    last_checked_date: Optional[date] = None
    next_due_date: Optional[date] = None
    notes: Optional[str] = None
    exemption_reason: Optional[str] = None

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class ApparatusNFPAComplianceResponse(ApparatusNFPAComplianceBase):
    """Schema for NFPA compliance response"""

    id: str
    organization_id: str
    last_checked_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


class NFPARequiredMaintenanceStatus(BaseModel):
    """One NFPA-required maintenance test and where this apparatus stands."""

    maintenance_type_id: str
    name: str
    nfpa_reference: Optional[str] = None
    last_completed_date: Optional[date] = None
    last_record_id: Optional[str] = None
    next_due_date: Optional[date] = None
    # current, due_soon, overdue, scheduled, never_performed
    status: str

    model_config = _response_config


class NFPAComplianceItemStatus(BaseModel):
    """A compliance-list record, with an overdue status the server worked out."""

    record: ApparatusNFPAComplianceResponse
    # The stored status, or "overdue" once its next due date has passed.
    status: str

    model_config = _response_config


class ApparatusNFPASummaryResponse(BaseModel):
    """NFPA standing for one apparatus (``ApparatusService.get_nfpa_summary``)."""

    apparatus_id: str
    as_of: date
    required_maintenance: List[NFPARequiredMaintenanceStatus]
    compliance_items: List[NFPAComplianceItemStatus]
    overdue_count: int
    due_soon_count: int
    never_performed_count: int

    model_config = _response_config


class ApparatusNFPASettingsResponse(BaseModel):
    """Whether this department tracks NFPA apparatus compliance, and why."""

    enabled: bool
    default_for_organization_type: bool
    # None until the department chooses; then the choice overrides the default.
    explicit_choice: Optional[bool] = None

    model_config = _response_config


# =============================================================================
# Report Config Schemas
# =============================================================================


class ScheduleFrequencyEnum(str, Enum):
    DAILY = "daily"
    WEEKLY = "weekly"
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    YEARLY = "yearly"


class ReportTypeEnum(str, Enum):
    FLEET_STATUS = "fleet_status"
    MAINTENANCE = "maintenance"
    COST_ANALYSIS = "cost_analysis"
    CUSTOM = "custom"


class OutputFormatEnum(str, Enum):
    PDF = "pdf"
    CSV = "csv"
    EXCEL = "excel"


class ApparatusReportConfigBase(BaseModel):
    """Base report config schema"""

    name: str = Field(..., min_length=1, max_length=200, description="Report name")
    description: Optional[str] = None
    report_type: ReportTypeEnum = Field(..., description="Report type")

    # Schedule
    is_scheduled: bool = Field(default=False)
    schedule_frequency: Optional[ScheduleFrequencyEnum] = None
    schedule_day: Optional[int] = Field(
        None,
        ge=1,
        le=31,
        description="For weekly: day of week (1=Mon..7=Sun); for monthly: day of month (1-31)",
    )

    # Data Range
    data_range_type: Optional[str] = Field(None, max_length=50)
    data_range_days: Optional[int] = Field(None, ge=1, le=INT32_MAX)

    # Filters
    include_apparatus_ids: Optional[List[str]] = None
    include_type_ids: Optional[List[str]] = None
    include_status_ids: Optional[List[str]] = None
    include_archived: bool = Field(default=False)

    # Report Fields
    fields_to_include: Optional[List[str]] = None
    group_by: Optional[str] = Field(None, max_length=100)
    sort_by: Optional[str] = Field(None, max_length=100)
    sort_direction: Optional[str] = Field("asc", pattern="^(asc|desc)$")

    # Output
    output_format: OutputFormatEnum = Field(default=OutputFormatEnum.PDF)

    # Recipients
    email_recipients: Optional[List[str]] = None

    is_active: bool = Field(default=True)


class ApparatusReportConfigCreate(ApparatusReportConfigBase):
    """Schema for creating report config"""

    model_config = _REQUEST_CONFIG


class ApparatusReportConfigUpdate(BaseModel):
    """Schema for updating report config"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    report_type: Optional[ReportTypeEnum] = None

    is_scheduled: Optional[bool] = None
    schedule_frequency: Optional[ScheduleFrequencyEnum] = None
    schedule_day: Optional[int] = Field(
        None,
        ge=1,
        le=31,
        description="For weekly: day of week (1=Mon..7=Sun); for monthly: day of month (1-31)",
    )

    data_range_type: Optional[str] = Field(None, max_length=50)
    data_range_days: Optional[int] = Field(None, ge=1, le=INT32_MAX)

    include_apparatus_ids: Optional[List[str]] = None
    include_type_ids: Optional[List[str]] = None
    include_status_ids: Optional[List[str]] = None
    include_archived: Optional[bool] = None

    fields_to_include: Optional[List[str]] = None
    group_by: Optional[str] = Field(None, max_length=100)
    sort_by: Optional[str] = Field(None, max_length=100)
    sort_direction: Optional[str] = Field(None, pattern="^(asc|desc)$")

    output_format: Optional[OutputFormatEnum] = None

    email_recipients: Optional[List[str]] = None

    is_active: Optional[bool] = None


class ApparatusReportConfigResponse(ApparatusReportConfigBase):
    """Schema for report config response"""

    id: str
    organization_id: str
    next_run_date: Optional[datetime] = None
    last_run_date: Optional[datetime] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Service Provider Schemas
# =============================================================================


class ComponentTypeEnum(str, Enum):
    ENGINE = "engine"
    PUMP = "pump"
    AERIAL = "aerial"
    CHASSIS = "chassis"
    DRIVETRAIN = "drivetrain"
    BRAKES = "brakes"
    ELECTRICAL = "electrical"
    HYDRAULIC = "hydraulic"
    BODY = "body"
    CAB = "cab"
    TANK = "tank"
    FOAM_SYSTEM = "foam_system"
    COOLING = "cooling"
    EXHAUST = "exhaust"
    LIGHTING = "lighting"
    COMMUNICATIONS = "communications"
    SAFETY_EQUIPMENT = "safety_equipment"
    HVAC = "hvac"
    TIRES_WHEELS = "tires_wheels"
    OTHER = "other"


class ComponentConditionEnum(str, Enum):
    EXCELLENT = "excellent"
    GOOD = "good"
    FAIR = "fair"
    POOR = "poor"
    CRITICAL = "critical"


class NoteTypeEnum(str, Enum):
    OBSERVATION = "observation"
    REPAIR = "repair"
    ISSUE = "issue"
    INSPECTION = "inspection"
    UPDATE = "update"


class NoteSeverityEnum(str, Enum):
    INFO = "info"
    LOW = "low"
    MEDIUM = "medium"
    HIGH = "high"
    CRITICAL = "critical"


class NoteStatusEnum(str, Enum):
    OPEN = "open"
    IN_PROGRESS = "in_progress"
    RESOLVED = "resolved"
    DEFERRED = "deferred"


def _refuse_is_active(data: Any, record: str) -> Any:
    """Refuse ``isActive`` on an edit-gated update (AP2-48, owner 2026-12-10).

    Archiving and restoring take ``apparatus.manage`` and stamp who and when;
    a PATCH carrying the flag would be a second, unstamped way in for anyone
    with ``apparatus.edit``. Refused rather than dropped, so a caller sending
    it learns where archiving lives instead of getting a 200 that did nothing.
    """
    if isinstance(data, dict) and ("isActive" in data or "is_active" in data):
        raise ValueError(
            f"A {record} is archived or restored with its archive and restore "
            "actions, not by editing it."
        )
    return data


class ApparatusServiceProviderBase(BaseModel):
    """Base service provider schema"""

    name: str = Field(..., min_length=1, max_length=200)
    company_name: Optional[str] = Field(None, max_length=200)
    contact_name: Optional[str] = Field(None, max_length=200)

    phone: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(
        None, max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
    )
    address: Optional[str] = None
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip_code: Optional[str] = Field(None, max_length=20)
    website: Optional[str] = Field(None, max_length=300, pattern=r"^https?://")

    specialties: Optional[List[ComponentTypeEnum]] = None
    certifications: Optional[List[str]] = None
    is_emergency_service: bool = Field(default=False)

    license_number: Optional[str] = Field(None, max_length=100)
    insurance_info: Optional[str] = None
    tax_id: Optional[str] = Field(None, max_length=50)

    is_preferred: bool = Field(default=False)
    rating: Optional[int] = Field(None, ge=1, le=5)

    notes: Optional[str] = None
    contract_info: Optional[str] = None
    is_active: bool = Field(default=True)


class ApparatusServiceProviderCreate(ApparatusServiceProviderBase):
    """Schema for creating service provider"""

    model_config = _REQUEST_CONFIG


class ApparatusServiceProviderUpdate(BaseModel):
    """Schema for updating service provider"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    company_name: Optional[str] = Field(None, max_length=200)
    contact_name: Optional[str] = Field(None, max_length=200)

    phone: Optional[str] = Field(None, max_length=50)
    # Same patterns as the Base: the Response inherits them, so a value let
    # through here would be stored and then fail every read (AP2-32).
    email: Optional[str] = Field(
        None, max_length=200, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$"
    )
    address: Optional[str] = None
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip_code: Optional[str] = Field(None, max_length=20)
    website: Optional[str] = Field(None, max_length=300, pattern=r"^https?://")

    specialties: Optional[List[ComponentTypeEnum]] = None
    certifications: Optional[List[str]] = None
    is_emergency_service: Optional[bool] = None

    license_number: Optional[str] = Field(None, max_length=100)
    insurance_info: Optional[str] = None
    tax_id: Optional[str] = Field(None, max_length=50)

    is_preferred: Optional[bool] = None
    rating: Optional[int] = Field(None, ge=1, le=5)

    notes: Optional[str] = None
    contract_info: Optional[str] = None

    @model_validator(mode="before")
    @classmethod
    def _no_archive_flag(cls, data: Any) -> Any:
        return _refuse_is_active(data, "service provider")


class ApparatusServiceProviderResponse(ApparatusServiceProviderBase):
    """Schema for service provider response"""

    id: str
    organization_id: str
    archived_at: Optional[datetime] = None
    archived_by: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Component Schemas
# =============================================================================


class ApparatusComponentBase(BaseModel):
    """Base component schema"""

    apparatus_id: str = Field(..., description="Apparatus ID")
    name: str = Field(..., min_length=1, max_length=200, description="Component name")
    component_type: ComponentTypeEnum = Field(default=ComponentTypeEnum.OTHER)
    description: Optional[str] = None

    manufacturer: Optional[str] = Field(None, max_length=200)
    model_number: Optional[str] = Field(None, max_length=100)
    serial_number: Optional[str] = Field(None, max_length=100)

    install_date: Optional[date] = None
    warranty_expiration: Optional[date] = None
    expected_life_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    condition: ComponentConditionEnum = Field(default=ComponentConditionEnum.GOOD)
    last_serviced_date: Optional[date] = None
    last_inspected_date: Optional[date] = None

    notes: Optional[str] = None
    sort_order: int = Field(default=0, ge=0, le=INT32_MAX)
    is_active: bool = Field(default=True)


class ApparatusComponentCreate(ApparatusComponentBase):
    """Schema for creating component"""

    model_config = _REQUEST_CONFIG


class ApparatusComponentUpdate(BaseModel):
    """Schema for updating component"""

    model_config = _REQUEST_CONFIG

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    component_type: Optional[ComponentTypeEnum] = None
    description: Optional[str] = None

    manufacturer: Optional[str] = Field(None, max_length=200)
    model_number: Optional[str] = Field(None, max_length=100)
    serial_number: Optional[str] = Field(None, max_length=100)

    install_date: Optional[date] = None
    warranty_expiration: Optional[date] = None
    expected_life_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    condition: Optional[ComponentConditionEnum] = None
    last_serviced_date: Optional[date] = None
    last_inspected_date: Optional[date] = None

    notes: Optional[str] = None
    sort_order: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    @model_validator(mode="before")
    @classmethod
    def _no_archive_flag(cls, data: Any) -> Any:
        return _refuse_is_active(data, "component")


class ApparatusComponentResponse(ApparatusComponentBase):
    """Schema for component response"""

    id: str
    organization_id: str
    apparatus_id: str
    archived_at: Optional[datetime] = None
    archived_by: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Component Note Schemas
# =============================================================================

# NoteAttachment is defined earlier as FileAttachment
NoteAttachment = FileAttachment


class ApparatusComponentNoteBase(BaseModel):
    """Base component note schema"""

    component_id: str = Field(..., description="Component ID")
    apparatus_id: str = Field(..., description="Apparatus ID")

    title: str = Field(..., min_length=1, max_length=300)
    description: str = Field(..., min_length=1)
    note_type: NoteTypeEnum = Field(default=NoteTypeEnum.OBSERVATION)
    severity: NoteSeverityEnum = Field(default=NoteSeverityEnum.INFO)
    status: NoteStatusEnum = Field(default=NoteStatusEnum.OPEN)

    service_provider_id: Optional[str] = Field(None, description="Service provider")

    estimated_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    actual_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    resolution_notes: Optional[str] = None
    attachments: Optional[Sequence[NoteAttachment]] = None
    tags: Optional[List[str]] = None


class ApparatusComponentNoteCreate(ApparatusComponentNoteBase):
    """Schema for creating component note"""

    model_config = _REQUEST_CONFIG

    attachments: Optional[List[FileAttachmentInput]] = None


class ApparatusComponentNoteUpdate(BaseModel):
    """Schema for updating component note"""

    model_config = _REQUEST_CONFIG

    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None
    note_type: Optional[NoteTypeEnum] = None
    severity: Optional[NoteSeverityEnum] = None
    status: Optional[NoteStatusEnum] = None

    service_provider_id: Optional[str] = None

    estimated_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    actual_cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    resolution_notes: Optional[str] = None
    attachments: Optional[List[FileAttachmentInput]] = None
    tags: Optional[List[str]] = None


class ApparatusComponentNoteResponse(ApparatusComponentNoteBase):
    """Schema for component note response"""

    id: str
    organization_id: str
    created_by: Optional[str] = None
    reported_by: Optional[str] = None
    resolved_by: Optional[str] = None
    resolved_at: Optional[datetime] = None
    created_at: datetime
    updated_at: datetime

    model_config = _response_config


# =============================================================================
# Service Report Schema (compiled report for service techs)
# =============================================================================


class ApparatusServiceReport(UTCResponseBase):
    """Compiled service report for a vehicle or specific component area"""

    apparatus: ApparatusResponse
    components: List[ApparatusComponentResponse]
    open_issues: List[ApparatusComponentNoteResponse]
    recent_maintenance: List[ApparatusMaintenanceResponse]
    service_providers: List[ApparatusServiceProviderResponse]
    generated_at: datetime

    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)
