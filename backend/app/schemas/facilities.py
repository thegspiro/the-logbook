"""
Facilities Pydantic Schemas

Request and response schemas for facility-related endpoints.
"""

from datetime import date, datetime
from decimal import Decimal
from enum import Enum
from typing import List, Optional

from pydantic import (
    AliasChoices,
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)
from pydantic.alias_generators import to_camel

from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import INT32_MAX, INT32_MIN, MONEY_MAX, decimal_max

# Shared config for response schemas
_response_config = ConfigDict(
    from_attributes=True, alias_generator=to_camel, populate_by_name=True
)


class FacilityDashboardCounts(BaseModel):
    """Unpaginated organization-wide counts used by the Facilities dashboard."""

    total_facilities: int
    operational_facilities: int
    overdue_maintenance: int
    # Overdue and due within 30 days together; the overdue ones are also
    # counted on their own.
    upcoming_inspections: int
    overdue_inspections: int

    model_config = _response_config


class FacilityDashboardMaintenancePreview(BaseModel):
    """Bounded maintenance row with its facility name for dashboard display."""

    id: str
    facility_id: str
    facility_name: str
    description: Optional[str] = None
    due_date: Optional[date] = None
    completed_date: Optional[date] = None
    updated_at: Optional[datetime] = None

    model_config = _response_config


class FacilityDashboardInspectionPreview(BaseModel):
    """Bounded upcoming inspection row with its facility name."""

    id: str
    facility_id: str
    facility_name: str
    title: str
    next_inspection_date: date
    is_overdue: bool

    model_config = _response_config


class FacilityDashboardSummary(FacilityDashboardCounts):
    """Counts plus globally ordered, bounded Facilities dashboard previews."""

    overdue_maintenance_records: List[FacilityDashboardMaintenancePreview]
    upcoming_inspection_records: List[FacilityDashboardInspectionPreview]
    recent_maintenance_completions: List[FacilityDashboardMaintenancePreview]


# =============================================================================
# Schema Enums (mirror model enums for API layer)
# =============================================================================


class FacilityCategoryEnum(str, Enum):
    STATION = "station"
    TRAINING = "training"
    ADMINISTRATION = "administration"
    STORAGE = "storage"
    MEETING_HALL = "meeting_hall"
    COMMUNITY = "community"
    OTHER = "other"


class FacilitySystemTypeEnum(str, Enum):
    HVAC = "hvac"
    ELECTRICAL = "electrical"
    PLUMBING = "plumbing"
    FIRE_SUPPRESSION = "fire_suppression"
    FIRE_ALARM = "fire_alarm"
    SECURITY = "security"
    ROOFING = "roofing"
    STRUCTURAL = "structural"
    ELEVATOR = "elevator"
    GENERATOR = "generator"
    COMMUNICATIONS = "communications"
    DOORS_WINDOWS = "doors_windows"
    FLOORING = "flooring"
    PAINTING = "painting"
    LANDSCAPING = "landscaping"
    PARKING = "parking"
    EXHAUST_EXTRACTION = "exhaust_extraction"
    CASCADE_AIR = "cascade_air"
    DECONTAMINATION = "decontamination"
    BAY_DOOR = "bay_door"
    AIR_QUALITY_MONITOR = "air_quality_monitor"
    PPE_CLEANING = "ppe_cleaning"
    ALERTING_SYSTEM = "alerting_system"
    SHORE_POWER = "shore_power"
    OTHER = "other"


class FacilitySystemConditionEnum(str, Enum):
    EXCELLENT = "excellent"
    GOOD = "good"
    FAIR = "fair"
    POOR = "poor"
    CRITICAL = "critical"


class MaintenanceCategoryEnum(str, Enum):
    PREVENTIVE = "preventive"
    REPAIR = "repair"
    INSPECTION = "inspection"
    RENOVATION = "renovation"
    CLEANING = "cleaning"
    SAFETY = "safety"
    OTHER = "other"


class MaintenanceIntervalUnitEnum(str, Enum):
    DAYS = "days"
    WEEKS = "weeks"
    MONTHS = "months"
    YEARS = "years"


class InspectionTypeEnum(str, Enum):
    FIRE = "fire"
    BUILDING_CODE = "building_code"
    HEALTH = "health"
    ADA = "ada"
    ENVIRONMENTAL = "environmental"
    INSURANCE = "insurance"
    ROUTINE = "routine"
    OTHER = "other"


class UtilityTypeEnum(str, Enum):
    ELECTRIC = "electric"
    GAS = "gas"
    WATER = "water"
    SEWER = "sewer"
    INTERNET = "internet"
    PHONE = "phone"
    TRASH = "trash"
    OTHER = "other"


class BillingCycleEnum(str, Enum):
    MONTHLY = "monthly"
    QUARTERLY = "quarterly"
    ANNUAL = "annual"
    OTHER = "other"


class KeyTypeEnum(str, Enum):
    PHYSICAL_KEY = "physical_key"
    FOB = "fob"
    ACCESS_CODE = "access_code"
    KEY_CARD = "key_card"
    BIOMETRIC = "biometric"
    COMBINATION = "combination"
    OTHER = "other"


class ZoneClassificationEnum(str, Enum):
    HOT = "hot"
    TRANSITION = "transition"
    COLD = "cold"
    UNCLASSIFIED = "unclassified"


class RoomTypeEnum(str, Enum):
    APPARATUS_BAY = "apparatus_bay"
    BUNK_ROOM = "bunk_room"
    KITCHEN = "kitchen"
    BATHROOM = "bathroom"
    OFFICE = "office"
    TRAINING_ROOM = "training_room"
    STORAGE = "storage"
    MECHANICAL = "mechanical"
    LOBBY = "lobby"
    COMMON_AREA = "common_area"
    LAUNDRY = "laundry"
    GYM = "gym"
    DECONTAMINATION = "decontamination"
    DISPATCH = "dispatch"
    OTHER = "other"


class EmergencyContactTypeEnum(str, Enum):
    UTILITY_PROVIDER = "utility_provider"
    ALARM_COMPANY = "alarm_company"
    ELEVATOR_SERVICE = "elevator_service"
    PLUMBER = "plumber"
    ELECTRICIAN = "electrician"
    HVAC_SERVICE = "hvac_service"
    LOCKSMITH = "locksmith"
    GENERAL_CONTRACTOR = "general_contractor"
    FIRE_PROTECTION = "fire_protection"
    PEST_CONTROL = "pest_control"
    ROOFING = "roofing"
    JANITORIAL = "janitorial"
    OTHER = "other"


class ShutoffTypeEnum(str, Enum):
    WATER_MAIN = "water_main"
    GAS_MAIN = "gas_main"
    ELECTRICAL_MAIN = "electrical_main"
    FIRE_SUPPRESSION = "fire_suppression"
    HVAC = "hvac"
    IRRIGATION = "irrigation"
    OTHER = "other"


class CapitalProjectTypeEnum(str, Enum):
    RENOVATION = "renovation"
    NEW_CONSTRUCTION = "new_construction"
    REPAIR = "repair"
    UPGRADE = "upgrade"
    EXPANSION = "expansion"
    DEMOLITION = "demolition"
    ENVIRONMENTAL = "environmental"
    ADA_COMPLIANCE = "ada_compliance"
    OTHER = "other"


class CapitalProjectStatusEnum(str, Enum):
    PLANNING = "planning"
    APPROVED = "approved"
    BIDDING = "bidding"
    IN_PROGRESS = "in_progress"
    ON_HOLD = "on_hold"
    COMPLETED = "completed"
    CANCELLED = "cancelled"


class InsurancePolicyTypeEnum(str, Enum):
    PROPERTY = "property"
    LIABILITY = "liability"
    FLOOD = "flood"
    EARTHQUAKE = "earthquake"
    WORKERS_COMP = "workers_comp"
    UMBRELLA = "umbrella"
    EQUIPMENT = "equipment"
    OTHER = "other"


class ComplianceTypeEnum(str, Enum):
    ADA = "ada"
    FIRE_CODE = "fire_code"
    BUILDING_CODE = "building_code"
    HEALTH = "health"
    ENVIRONMENTAL = "environmental"
    OSHA = "osha"
    NFPA = "nfpa"
    OTHER = "other"


# =============================================================================
# Shared Attachment Schema
# =============================================================================


class FileAttachment(BaseModel):
    """Attachment reference for files"""

    file_path: str
    file_name: str
    mime_type: Optional[str] = None


# =============================================================================
# Facility Type Schemas
# =============================================================================


class FacilityTypeBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = None
    category: Optional[FacilityCategoryEnum] = FacilityCategoryEnum.OTHER


class FacilityTypeCreate(FacilityTypeBase):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    # Offered by the settings dialog on create; without it the choice is
    # silently dropped and the lookup comes back active.
    is_active: bool = True


class FacilityTypeUpdate(BaseModel):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = None
    category: Optional[FacilityCategoryEnum] = None
    is_active: Optional[bool] = None


class FacilityTypeResponse(FacilityTypeBase):
    id: str
    organization_id: Optional[str] = None
    is_system: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


class FacilityTypeListItem(BaseModel):
    id: str
    name: str
    category: Optional[FacilityCategoryEnum] = None
    is_system: bool
    is_active: bool
    # How many facilities reference this type. The settings screen shows it and
    # disables Delete on a non-zero count; without it every row read 0, so the
    # button was enabled for lookups the server then refused with a 400.
    usage_count: int = 0
    model_config = _response_config


# =============================================================================
# Facility Status Schemas
# =============================================================================


class FacilityStatusBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = None
    color: Optional[str] = Field(None, max_length=7, pattern=r"^#[0-9a-fA-F]{6}$")
    is_operational: bool = True


class FacilityStatusCreate(FacilityStatusBase):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    is_active: bool = True


class FacilityStatusUpdate(BaseModel):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(None, min_length=1, max_length=100)
    description: Optional[str] = None
    color: Optional[str] = Field(None, max_length=7, pattern=r"^#[0-9a-fA-F]{6}$")
    is_operational: Optional[bool] = None
    is_active: Optional[bool] = None


class FacilityStatusResponse(FacilityStatusBase):
    id: str
    organization_id: Optional[str] = None
    is_system: bool
    is_active: bool
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


class FacilityStatusListItem(BaseModel):
    id: str
    name: str
    color: Optional[str] = None
    is_operational: bool
    is_system: bool
    is_active: bool
    usage_count: int = 0
    model_config = _response_config


# =============================================================================
# Facility Schemas
# =============================================================================


def _blank_facility_number(value: Optional[str]) -> Optional[str]:
    """FAC2-34: a blank number is no number. The unique index on
    (organization_id, facility_number) treats '' as a real value, so a second
    blank collided with the first; NULL is what "unnumbered" means there."""
    if value is None:
        return None
    stripped = value.strip()
    return stripped or None


class FacilityBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    facility_number: Optional[str] = Field(None, max_length=50)
    facility_type_id: Optional[str] = Field(None, description="Facility type ID")
    status_id: Optional[str] = Field(None, description="Facility status ID")

    # Address
    address_line1: Optional[str] = Field(None, max_length=200)
    address_line2: Optional[str] = Field(None, max_length=200)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip_code: Optional[str] = Field(None, max_length=20)
    county: Optional[str] = Field(None, max_length=100)
    latitude: Optional[Decimal] = Field(
        None, ge=-decimal_max(10, 7), le=decimal_max(10, 7)
    )
    longitude: Optional[Decimal] = Field(
        None, ge=-decimal_max(10, 7), le=decimal_max(10, 7)
    )

    # Building info
    year_built: Optional[int] = Field(None, ge=1800, le=2100)
    year_renovated: Optional[int] = Field(None, ge=1800, le=2100)
    square_footage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    num_floors: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    num_bays: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    lot_size_acres: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    # Ownership. lease_expiration and property_tax_id are sensitive lease
    # terms: FacilityResponse nulls them for callers without
    # facilities.view_sensitive/edit/manage (see _facility_response_for in
    # the facilities endpoints) — route any new response path through that
    # helper.
    is_owned: bool = True
    lease_expiration: Optional[date] = None
    property_tax_id: Optional[str] = Field(None, max_length=100)

    # Capacity
    max_occupancy: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    sleeping_quarters: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    # Contact
    phone: Optional[str] = Field(None, max_length=50)
    fax: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(None, max_length=200)

    # Description
    description: Optional[str] = None
    notes: Optional[str] = None


class FacilityCreate(FacilityBase):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    # On the write schemas only: FacilityResponse inherits FacilityBase, and a
    # number already stored must be returned as stored, matching the list.
    @field_validator("facility_number")
    @classmethod
    def _facility_number_blank_is_none(cls, value: Optional[str]) -> Optional[str]:
        return _blank_facility_number(value)


class FacilityUpdate(BaseModel):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    facility_number: Optional[str] = Field(None, max_length=50)
    facility_type_id: Optional[str] = None
    status_id: Optional[str] = None

    address_line1: Optional[str] = Field(None, max_length=200)
    address_line2: Optional[str] = Field(None, max_length=200)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip_code: Optional[str] = Field(None, max_length=20)
    county: Optional[str] = Field(None, max_length=100)
    latitude: Optional[Decimal] = Field(
        None, ge=-decimal_max(10, 7), le=decimal_max(10, 7)
    )
    longitude: Optional[Decimal] = Field(
        None, ge=-decimal_max(10, 7), le=decimal_max(10, 7)
    )

    year_built: Optional[int] = Field(None, ge=1800, le=2100)
    year_renovated: Optional[int] = Field(None, ge=1800, le=2100)
    square_footage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    num_floors: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    num_bays: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    lot_size_acres: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)

    is_owned: Optional[bool] = None
    lease_expiration: Optional[date] = None
    property_tax_id: Optional[str] = Field(None, max_length=100)

    max_occupancy: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    sleeping_quarters: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    phone: Optional[str] = Field(None, max_length=50)
    fax: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(None, max_length=200)

    description: Optional[str] = None
    notes: Optional[str] = None

    @field_validator("facility_number")
    @classmethod
    def _facility_number_blank_is_none(cls, value: Optional[str]) -> Optional[str]:
        return _blank_facility_number(value)


class FacilityResponse(FacilityBase):
    id: str
    organization_id: str
    is_archived: bool
    status_changed_at: Optional[datetime] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    facility_type: Optional[FacilityTypeListItem] = None
    status_record: Optional[FacilityStatusListItem] = None

    model_config = _response_config


class FacilityListItem(BaseModel):
    id: str
    name: str
    facility_number: Optional[str] = None
    address_line1: Optional[str] = None
    address_line2: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip_code: Optional[str] = None
    county: Optional[str] = None
    phone: Optional[str] = None
    fax: Optional[str] = None
    email: Optional[str] = None
    is_archived: bool
    facility_type: Optional[FacilityTypeListItem] = None
    status_record: Optional[FacilityStatusListItem] = None
    model_config = _response_config


class FacilityPageResponse(BaseModel):
    """A page of facilities plus the total matching organization-wide count."""

    items: List[FacilityListItem]
    total: int
    skip: int
    limit: int

    model_config = _response_config


# =============================================================================
# Facility Photo Schemas
# =============================================================================


class FacilityPhotoCreate(BaseModel):
    facility_id: str
    file_path: str
    file_name: str = Field(..., max_length=200)
    mime_type: Optional[str] = Field(None, max_length=100)
    caption: Optional[str] = Field(None, max_length=500)
    is_primary: bool = False


class FacilityPhotoUpdate(BaseModel):
    caption: Optional[str] = Field(None, max_length=500)
    is_primary: Optional[bool] = None


class FacilityPhotoResponse(BaseModel):
    # Deliberately does not inherit FacilityPhotoCreate: `file_path` is an
    # internal storage location, not something a `facilities.view` holder
    # (the baseline permission gating these reads) should learn — mirrors
    # DocumentResponse in the generic Documents module, which excludes the
    # same field for the same reason.
    id: str
    organization_id: str
    facility_id: str
    # The id the page downloads through ``/documents/{id}/download``, where the
    # folder's own access rules decide (FAC2-25). None for a record filed
    # before files were kept in shared document storage.
    document_id: Optional[str] = None
    file_name: str
    mime_type: Optional[str] = None
    caption: Optional[str] = None
    is_primary: bool = False
    uploaded_by: Optional[str] = None
    uploaded_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Document Schemas
# =============================================================================


class FacilityDocumentCreate(BaseModel):
    facility_id: str
    file_path: str
    file_name: str = Field(..., max_length=200)
    mime_type: Optional[str] = Field(None, max_length=100)
    document_type: Optional[str] = Field(None, max_length=100)
    description: Optional[str] = None
    document_date: Optional[date] = None
    expiration_date: Optional[date] = None


class FacilityDocumentUpdate(BaseModel):
    document_type: Optional[str] = Field(None, max_length=100)
    description: Optional[str] = None
    document_date: Optional[date] = None
    expiration_date: Optional[date] = None


class FacilityDocumentResponse(BaseModel):
    # Deliberately does not inherit FacilityDocumentCreate: `file_path` is an
    # internal storage location, not something a `facilities.view` holder
    # (the baseline permission gating these reads) should learn — mirrors
    # DocumentResponse in the generic Documents module, which excludes the
    # same field for the same reason.
    id: str
    organization_id: str
    facility_id: str
    # See FacilityPhotoResponse.document_id.
    document_id: Optional[str] = None
    file_name: str
    mime_type: Optional[str] = None
    document_type: Optional[str] = None
    description: Optional[str] = None
    document_date: Optional[date] = None
    expiration_date: Optional[date] = None
    uploaded_by: Optional[str] = None
    uploaded_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Maintenance Type Schemas
# =============================================================================


class FacilityMaintenanceTypeBase(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: Optional[str] = None
    category: Optional[MaintenanceCategoryEnum] = MaintenanceCategoryEnum.OTHER
    default_interval_value: Optional[int] = Field(
        None, ge=1, le=INT32_MAX, description="Reference only: schedules nothing"
    )
    default_interval_unit: Optional[MaintenanceIntervalUnitEnum] = None


class FacilityMaintenanceTypeCreate(FacilityMaintenanceTypeBase):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    is_active: bool = True


class FacilityMaintenanceTypeUpdate(BaseModel):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    category: Optional[MaintenanceCategoryEnum] = None
    default_interval_value: Optional[int] = Field(
        None, ge=1, le=INT32_MAX, description="Reference only: schedules nothing"
    )
    default_interval_unit: Optional[MaintenanceIntervalUnitEnum] = None
    is_active: Optional[bool] = None


class FacilityMaintenanceTypeResponse(FacilityMaintenanceTypeBase):
    id: str
    organization_id: Optional[str] = None
    is_system: bool
    is_active: bool
    usage_count: int = 0
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Maintenance Record Schemas
# =============================================================================


class FacilityMaintenanceBase(BaseModel):
    facility_id: str = Field(..., description="Facility ID")
    maintenance_type_id: Optional[str] = Field(None, description="Maintenance type ID")
    system_id: Optional[str] = Field(
        None, description="Building system this maintenance targets"
    )

    scheduled_date: Optional[date] = None
    due_date: Optional[date] = None
    completed_date: Optional[date] = None
    performed_by: Optional[str] = Field(None, max_length=200)

    description: Optional[str] = None
    work_performed: Optional[str] = None
    findings: Optional[str] = None

    cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    vendor: Optional[str] = Field(None, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)
    work_order_number: Optional[str] = Field(None, max_length=100)

    next_due_date: Optional[date] = None

    notes: Optional[str] = None


class FacilityMaintenanceCreate(FacilityMaintenanceBase):
    is_completed: bool = Field(default=False)
    completed_by: Optional[str] = Field(
        None,
        description=(
            "Member who completed the work, for a record created completed. "
            "Defaults to the person entering it."
        ),
    )

    # Historic entry support
    is_historic: bool = Field(default=False)
    occurred_date: Optional[date] = Field(
        None,
        description="Actual date the work was performed (required when is_historic=True)",
    )
    historic_source: Optional[str] = Field(None, max_length=200)


class FacilityMaintenanceUpdate(BaseModel):
    # Moves the record to another facility in the organization (FAC2-8). A
    # system of the old facility has to be changed or cleared in the same save.
    facility_id: Optional[str] = None
    maintenance_type_id: Optional[str] = None
    system_id: Optional[str] = None

    scheduled_date: Optional[date] = None
    due_date: Optional[date] = None
    completed_date: Optional[date] = None
    performed_by: Optional[str] = Field(None, max_length=200)

    is_completed: Optional[bool] = None

    description: Optional[str] = None
    work_performed: Optional[str] = None
    findings: Optional[str] = None

    cost: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    vendor: Optional[str] = Field(None, max_length=200)
    invoice_number: Optional[str] = Field(None, max_length=100)
    work_order_number: Optional[str] = Field(None, max_length=100)

    next_due_date: Optional[date] = None

    notes: Optional[str] = None

    occurred_date: Optional[date] = None
    historic_source: Optional[str] = Field(None, max_length=200)


class FacilityMaintenanceResponse(FacilityMaintenanceBase):
    id: str
    organization_id: str
    is_completed: bool
    is_overdue: bool
    completed_by: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime

    is_historic: bool = False
    occurred_date: Optional[date] = None
    historic_source: Optional[str] = None

    maintenance_type: Optional[FacilityMaintenanceTypeResponse] = None

    model_config = _response_config


# =============================================================================
# Facility System Schemas
# =============================================================================


class FacilitySystemBase(BaseModel):
    facility_id: str = Field(..., description="Facility ID")
    name: str = Field(..., min_length=1, max_length=200)
    system_type: FacilitySystemTypeEnum = FacilitySystemTypeEnum.OTHER
    description: Optional[str] = None

    manufacturer: Optional[str] = Field(None, max_length=200)
    model_number: Optional[str] = Field(None, max_length=100)
    serial_number: Optional[str] = Field(None, max_length=100)

    install_date: Optional[date] = None
    warranty_expiration: Optional[date] = None
    expected_life_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    condition: FacilitySystemConditionEnum = FacilitySystemConditionEnum.GOOD
    last_serviced_date: Optional[date] = None
    last_inspected_date: Optional[date] = None

    last_tested_date: Optional[date] = None
    next_test_due: Optional[date] = None
    test_result: Optional[str] = Field(None, max_length=50)
    certification_number: Optional[str] = Field(None, max_length=100)
    certified_by: Optional[str] = Field(None, max_length=200)
    test_frequency_days: Optional[int] = Field(
        None, ge=1, le=INT32_MAX, description="Reference only: schedules nothing"
    )

    notes: Optional[str] = None
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)
    is_active: bool = True


class FacilitySystemCreate(FacilitySystemBase):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)


class FacilitySystemUpdate(BaseModel):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    system_type: Optional[FacilitySystemTypeEnum] = None
    description: Optional[str] = None

    manufacturer: Optional[str] = Field(None, max_length=200)
    model_number: Optional[str] = Field(None, max_length=100)
    serial_number: Optional[str] = Field(None, max_length=100)

    install_date: Optional[date] = None
    warranty_expiration: Optional[date] = None
    expected_life_years: Optional[int] = Field(None, ge=0, le=INT32_MAX)

    condition: Optional[FacilitySystemConditionEnum] = None
    last_serviced_date: Optional[date] = None
    last_inspected_date: Optional[date] = None

    last_tested_date: Optional[date] = None
    next_test_due: Optional[date] = None
    test_result: Optional[str] = Field(None, max_length=50)
    certification_number: Optional[str] = Field(None, max_length=100)
    certified_by: Optional[str] = Field(None, max_length=200)
    test_frequency_days: Optional[int] = Field(
        None, ge=1, le=INT32_MAX, description="Reference only: schedules nothing"
    )

    notes: Optional[str] = None
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    is_active: Optional[bool] = None


class FacilitySystemResponse(FacilitySystemBase):
    id: str
    organization_id: str
    archived_at: Optional[datetime] = None
    archived_by: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Inspection Schemas
# =============================================================================


class FacilityInspectionBase(BaseModel):
    facility_id: str = Field(..., description="Facility ID")
    inspection_type: InspectionTypeEnum = InspectionTypeEnum.ROUTINE
    title: str = Field(..., min_length=1, max_length=300)
    description: Optional[str] = None

    inspection_date: date
    next_inspection_date: Optional[date] = None

    passed: Optional[bool] = None
    inspector_name: Optional[str] = Field(None, max_length=200)
    inspector_organization: Optional[str] = Field(None, max_length=200)
    certificate_number: Optional[str] = Field(None, max_length=100)
    inspector_license_number: Optional[str] = Field(None, max_length=100)
    inspector_agency: Optional[str] = Field(None, max_length=200)

    findings: Optional[str] = None
    corrective_actions: Optional[str] = None
    corrective_action_deadline: Optional[date] = None
    corrective_action_completed: bool = False
    corrective_action_completed_date: Optional[date] = None

    notes: Optional[str] = None


class FacilityInspectionCreate(FacilityInspectionBase):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)


class FacilityInspectionUpdate(BaseModel):
    # Moves the record to another facility in the organization (FAC2-8).
    facility_id: Optional[str] = None
    inspection_type: Optional[InspectionTypeEnum] = None
    title: Optional[str] = Field(None, min_length=1, max_length=300)
    description: Optional[str] = None

    inspection_date: Optional[date] = None
    next_inspection_date: Optional[date] = None

    passed: Optional[bool] = None
    inspector_name: Optional[str] = Field(None, max_length=200)
    inspector_organization: Optional[str] = Field(None, max_length=200)
    certificate_number: Optional[str] = Field(None, max_length=100)
    inspector_license_number: Optional[str] = Field(None, max_length=100)
    inspector_agency: Optional[str] = Field(None, max_length=200)

    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    findings: Optional[str] = None
    corrective_actions: Optional[str] = None
    corrective_action_deadline: Optional[date] = None
    corrective_action_completed: Optional[bool] = None
    corrective_action_completed_date: Optional[date] = None

    notes: Optional[str] = None


class FacilityInspectionResponse(FacilityInspectionBase):
    id: str
    # Decided by FacilitiesService, which the dashboards and lists count by:
    # a later inspection of the same type retires this one's next date, and a
    # date that passes with none held is overdue (FAC2-11).
    next_inspection_superseded: bool = False
    next_inspection_overdue: bool = False
    organization_id: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Utility Account Schemas
# =============================================================================


class FacilityUtilityAccountBase(BaseModel):
    facility_id: str
    utility_type: UtilityTypeEnum
    provider_name: str = Field(..., max_length=200)
    account_number: Optional[str] = Field(None, max_length=100)
    meter_number: Optional[str] = Field(None, max_length=100)
    contact_phone: Optional[str] = Field(None, max_length=50)
    contact_email: Optional[str] = Field(None, max_length=200)
    emergency_phone: Optional[str] = Field(None, max_length=50)
    billing_cycle: Optional[BillingCycleEnum] = BillingCycleEnum.MONTHLY
    notes: Optional[str] = None
    is_active: bool = True


class FacilityUtilityAccountCreate(FacilityUtilityAccountBase):
    pass


class FacilityUtilityAccountUpdate(BaseModel):
    facility_id: Optional[str] = None
    utility_type: Optional[UtilityTypeEnum] = None
    provider_name: Optional[str] = Field(None, max_length=200)
    account_number: Optional[str] = Field(None, max_length=100)
    meter_number: Optional[str] = Field(None, max_length=100)
    contact_phone: Optional[str] = Field(None, max_length=50)
    contact_email: Optional[str] = Field(None, max_length=200)
    emergency_phone: Optional[str] = Field(None, max_length=50)
    billing_cycle: Optional[BillingCycleEnum] = None
    notes: Optional[str] = None
    is_active: Optional[bool] = None


class FacilityUtilityAccountResponse(FacilityUtilityAccountBase):
    id: str
    organization_id: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Utility Reading Schemas
# =============================================================================


class FacilityUtilityReadingCreate(BaseModel):
    utility_account_id: str
    reading_date: date
    period_start: Optional[date] = None
    period_end: Optional[date] = None
    amount: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    usage_quantity: Optional[Decimal] = Field(
        None, ge=-decimal_max(12, 3), le=decimal_max(12, 3)
    )
    usage_unit: Optional[str] = Field(None, max_length=50)
    notes: Optional[str] = None


class FacilityUtilityReadingUpdate(BaseModel):
    reading_date: Optional[date] = None
    period_start: Optional[date] = None
    period_end: Optional[date] = None
    amount: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    usage_quantity: Optional[Decimal] = Field(
        None, ge=-decimal_max(12, 3), le=decimal_max(12, 3)
    )
    usage_unit: Optional[str] = Field(None, max_length=50)
    notes: Optional[str] = None


class FacilityUtilityReadingResponse(UTCResponseBase):
    id: str
    organization_id: str
    utility_account_id: str
    reading_date: date
    period_start: Optional[date] = None
    period_end: Optional[date] = None
    amount: Optional[Decimal] = None
    usage_quantity: Optional[Decimal] = None
    usage_unit: Optional[str] = None
    notes: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Access Key Schemas
# =============================================================================


class FacilityAccessKeyBase(BaseModel):
    facility_id: str
    key_type: KeyTypeEnum
    key_identifier: Optional[str] = Field(None, max_length=100)
    description: Optional[str] = Field(None, max_length=300)
    assigned_to_user_id: Optional[str] = None
    assigned_to_name: Optional[str] = Field(None, max_length=200)
    issued_date: Optional[date] = None
    returned_date: Optional[date] = None
    is_active: bool = True
    notes: Optional[str] = None


class FacilityAccessKeyCreate(FacilityAccessKeyBase):
    pass


class FacilityAccessKeyUpdate(BaseModel):
    facility_id: Optional[str] = None
    key_type: Optional[KeyTypeEnum] = None
    key_identifier: Optional[str] = Field(None, max_length=100)
    description: Optional[str] = Field(None, max_length=300)
    assigned_to_user_id: Optional[str] = None
    assigned_to_name: Optional[str] = Field(None, max_length=200)
    issued_date: Optional[date] = None
    returned_date: Optional[date] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None


class FacilityAccessKeyResponse(FacilityAccessKeyBase):
    id: str
    organization_id: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Room Schemas
# =============================================================================


class FacilityRoomBase(BaseModel):
    facility_id: str
    # Room this one sits inside, e.g. a storage space within the volunteer
    # office. None means the room hangs directly off the facility.
    parent_room_id: Optional[str] = Field(None, min_length=1)
    name: str = Field(..., min_length=1, max_length=200)
    room_number: Optional[str] = Field(None, max_length=50)
    floor: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    room_type: RoomTypeEnum = RoomTypeEnum.OTHER
    zone_classification: ZoneClassificationEnum = ZoneClassificationEnum.UNCLASSIFIED
    square_footage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    capacity: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    description: Optional[str] = None
    equipment: Optional[str] = None
    sort_order: int = Field(0, ge=INT32_MIN, le=INT32_MAX)
    is_active: bool = True


class FacilityRoomCreate(FacilityRoomBase):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)


class FacilityRoomUpdate(BaseModel):
    # Spaces alone are not a name.
    model_config = ConfigDict(str_strip_whitespace=True)

    facility_id: Optional[str] = None
    # An explicit null moves the room back up to the facility's top level;
    # omitting the key leaves the current parent alone.
    parent_room_id: Optional[str] = Field(None, min_length=1)
    name: Optional[str] = Field(None, min_length=1, max_length=200)
    room_number: Optional[str] = Field(None, max_length=50)
    floor: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    room_type: Optional[RoomTypeEnum] = None
    zone_classification: Optional[ZoneClassificationEnum] = None
    square_footage: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    capacity: Optional[int] = Field(None, ge=0, le=INT32_MAX)
    description: Optional[str] = None
    equipment: Optional[str] = None
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    is_active: Optional[bool] = None


class FacilityRoomResponse(FacilityRoomBase):
    id: str
    organization_id: str
    created_by: Optional[str] = None
    updated_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    # Kiosk display code of the linked Location record (rooms sync to
    # Locations for Events/QR check-in). Attached by the service layer —
    # not a column on FacilityRoom itself.
    display_code: Optional[str] = None
    model_config = _response_config


# =============================================================================
# Facility Emergency Contact Schemas
# =============================================================================


class FacilityEmergencyContactBase(BaseModel):
    facility_id: str
    contact_type: EmergencyContactTypeEnum
    # Individually optional — the shipped ContactsSection.tsx form's own
    # "company name or contact name is required" rule allows a vendor with no
    # named contact, or a named contact (e.g. facility staff) with no
    # company. The "at least one" invariant is enforced on Create (below)
    # and re-checked against the merged row on Update
    # (FacilitiesService.update_emergency_contact) — deliberately NOT here,
    # even though FacilityEmergencyContactResponse also inherits this base:
    # a response's job is to report whatever is actually in the database,
    # not to re-enforce a write-time rule against it. FAC-52: a legacy row
    # written before this rule existed could have company_name="" (a valid
    # required-string value under the pre-migration schema, which had no
    # min_length) — enforcing the rule here would fail response
    # serialization with a 500 on every read of such a row, forever, for a
    # row nobody has written since.
    company_name: Optional[str] = Field(None, max_length=200)
    contact_name: Optional[str] = Field(None, max_length=200)
    phone: Optional[str] = Field(None, max_length=50)
    alt_phone: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(None, max_length=200)
    service_contract_number: Optional[str] = Field(None, max_length=100)
    priority: int = Field(default=1, ge=1, le=INT32_MAX)
    notes: Optional[str] = None
    is_active: bool = True


class FacilityEmergencyContactCreate(FacilityEmergencyContactBase):
    @model_validator(mode="after")
    def require_company_or_contact_name(self) -> "FacilityEmergencyContactCreate":
        if not (self.company_name or self.contact_name):
            raise ValueError("company_name or contact_name is required")
        return self


class FacilityEmergencyContactUpdate(BaseModel):
    facility_id: Optional[str] = None
    contact_type: Optional[EmergencyContactTypeEnum] = None
    company_name: Optional[str] = Field(None, max_length=200)
    contact_name: Optional[str] = Field(None, max_length=200)
    phone: Optional[str] = Field(None, max_length=50)
    alt_phone: Optional[str] = Field(None, max_length=50)
    email: Optional[str] = Field(None, max_length=200)
    service_contract_number: Optional[str] = Field(None, max_length=100)
    priority: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    notes: Optional[str] = None
    is_active: Optional[bool] = None


class FacilityEmergencyContactResponse(FacilityEmergencyContactBase):
    id: str
    organization_id: str
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Shutoff Location Schemas
# =============================================================================


class FacilityShutoffLocationCreate(BaseModel):
    facility_id: str
    shutoff_type: ShutoffTypeEnum
    location_description: str
    floor: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    notes: Optional[str] = None
    photo_path: Optional[str] = Field(None, max_length=500)


class FacilityShutoffLocationUpdate(BaseModel):
    facility_id: Optional[str] = None
    shutoff_type: Optional[ShutoffTypeEnum] = None
    location_description: Optional[str] = None
    floor: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    notes: Optional[str] = None
    photo_path: Optional[str] = Field(None, max_length=500)


class FacilityShutoffLocationResponse(UTCResponseBase):
    id: str
    organization_id: str
    facility_id: str
    shutoff_type: ShutoffTypeEnum
    location_description: str
    floor: Optional[int] = None
    notes: Optional[str] = None
    photo_path: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Capital Project Schemas
# =============================================================================


class FacilityCapitalProjectBase(BaseModel):
    facility_id: str
    project_name: str = Field(..., max_length=300)
    description: Optional[str] = None
    project_type: CapitalProjectTypeEnum = CapitalProjectTypeEnum.OTHER
    project_status: CapitalProjectStatusEnum = CapitalProjectStatusEnum.PLANNING
    estimated_cost: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    actual_cost: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    budget_source: Optional[str] = Field(None, max_length=300)
    start_date: Optional[date] = None
    estimated_completion: Optional[date] = None
    actual_completion: Optional[date] = None
    contractor_name: Optional[str] = Field(None, max_length=200)
    contractor_phone: Optional[str] = Field(None, max_length=50)
    contractor_email: Optional[str] = Field(None, max_length=200)
    project_manager: Optional[str] = Field(None, max_length=200)
    permit_numbers: Optional[str] = None
    notes: Optional[str] = None
    attachments: Optional[List[FileAttachment]] = None


class FacilityCapitalProjectCreate(FacilityCapitalProjectBase):
    pass


class FacilityCapitalProjectUpdate(BaseModel):
    facility_id: Optional[str] = None
    project_name: Optional[str] = Field(None, max_length=300)
    description: Optional[str] = None
    project_type: Optional[CapitalProjectTypeEnum] = None
    project_status: Optional[CapitalProjectStatusEnum] = None
    estimated_cost: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    actual_cost: Optional[Decimal] = Field(None, ge=0, le=decimal_max(12, 2))
    budget_source: Optional[str] = Field(None, max_length=300)
    start_date: Optional[date] = None
    estimated_completion: Optional[date] = None
    actual_completion: Optional[date] = None
    contractor_name: Optional[str] = Field(None, max_length=200)
    contractor_phone: Optional[str] = Field(None, max_length=50)
    contractor_email: Optional[str] = Field(None, max_length=200)
    project_manager: Optional[str] = Field(None, max_length=200)
    permit_numbers: Optional[str] = None
    notes: Optional[str] = None
    attachments: Optional[List[FileAttachment]] = None


class FacilityCapitalProjectResponse(FacilityCapitalProjectBase):
    id: str
    organization_id: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Insurance Policy Schemas
# =============================================================================


class FacilityInsurancePolicyBase(BaseModel):
    facility_id: str
    policy_type: InsurancePolicyTypeEnum
    policy_number: Optional[str] = Field(None, max_length=100)
    carrier_name: str = Field(..., max_length=200)
    agent_name: Optional[str] = Field(None, max_length=200)
    agent_phone: Optional[str] = Field(None, max_length=50)
    agent_email: Optional[str] = Field(None, max_length=200)
    coverage_amount: Optional[Decimal] = Field(None, ge=0, le=decimal_max(14, 2))
    deductible: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    annual_premium: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    effective_date: Optional[date] = None
    expiration_date: Optional[date] = None
    notes: Optional[str] = None
    attachments: Optional[List[FileAttachment]] = None
    is_active: bool = True


class FacilityInsurancePolicyCreate(FacilityInsurancePolicyBase):
    pass


class FacilityInsurancePolicyUpdate(BaseModel):
    facility_id: Optional[str] = None
    policy_type: Optional[InsurancePolicyTypeEnum] = None
    policy_number: Optional[str] = Field(None, max_length=100)
    carrier_name: Optional[str] = Field(None, max_length=200)
    agent_name: Optional[str] = Field(None, max_length=200)
    agent_phone: Optional[str] = Field(None, max_length=50)
    agent_email: Optional[str] = Field(None, max_length=200)
    coverage_amount: Optional[Decimal] = Field(None, ge=0, le=decimal_max(14, 2))
    deductible: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    annual_premium: Optional[Decimal] = Field(None, ge=0, le=MONEY_MAX)
    effective_date: Optional[date] = None
    expiration_date: Optional[date] = None
    notes: Optional[str] = None
    attachments: Optional[List[FileAttachment]] = None
    is_active: Optional[bool] = None


class FacilityInsurancePolicyResponse(FacilityInsurancePolicyBase):
    id: str
    organization_id: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Occupant Schemas
# =============================================================================


class FacilityOccupantBase(BaseModel):
    facility_id: str
    unit_name: str = Field(..., max_length=200)
    description: Optional[str] = None
    contact_name: Optional[str] = Field(None, max_length=200)
    contact_phone: Optional[str] = Field(None, max_length=50)
    effective_date: Optional[date] = None
    end_date: Optional[date] = None
    is_active: bool = True
    notes: Optional[str] = None


class FacilityOccupantCreate(FacilityOccupantBase):
    pass


class FacilityOccupantUpdate(BaseModel):
    facility_id: Optional[str] = None
    unit_name: Optional[str] = Field(None, max_length=200)
    description: Optional[str] = None
    contact_name: Optional[str] = Field(None, max_length=200)
    contact_phone: Optional[str] = Field(None, max_length=50)
    effective_date: Optional[date] = None
    end_date: Optional[date] = None
    is_active: Optional[bool] = None
    notes: Optional[str] = None


class FacilityOccupantResponse(FacilityOccupantBase):
    id: str
    organization_id: str
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Compliance Checklist Schemas
# =============================================================================


class FacilityComplianceChecklistBase(BaseModel):
    facility_id: str
    checklist_name: str = Field(..., max_length=300)
    description: Optional[str] = None
    compliance_type: ComplianceTypeEnum
    due_date: Optional[date] = None


class FacilityComplianceChecklistCreate(FacilityComplianceChecklistBase):
    pass


class FacilityComplianceChecklistUpdate(BaseModel):
    facility_id: Optional[str] = None
    checklist_name: Optional[str] = Field(None, max_length=300)
    description: Optional[str] = None
    compliance_type: Optional[ComplianceTypeEnum] = None
    due_date: Optional[date] = None
    is_completed: Optional[bool] = None
    completed_date: Optional[date] = None


class FacilityComplianceChecklistResponse(FacilityComplianceChecklistBase):
    id: str
    organization_id: str
    is_completed: bool
    completed_date: Optional[date] = None
    completed_by: Optional[str] = None
    created_by: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


# =============================================================================
# Facility Compliance Item Schemas
# =============================================================================


class FacilityComplianceItemCreate(BaseModel):
    # Optional, not required: POST /compliance-checklists/{checklist_id}/items
    # takes the checklist from the URL path, which is authoritative (mirrors
    # list_compliance_items' own checklist_id parameter). A value supplied
    # here is ignored by FacilitiesService.create_compliance_item — kept on
    # the schema only so FacilityComplianceItemUpdate's identical field
    # doesn't need special-casing wherever both are handled generically.
    checklist_id: Optional[str] = None
    # Named to match the already-shipped frontend contract
    # (ComplianceItemCreate.sort_order in facilitiesServices.ts); the ORM
    # column underneath is still FacilityComplianceItem.item_number
    # (unchanged to avoid a migration) — see create_compliance_item's own
    # translation of this field.
    sort_order: Optional[int] = Field(None, ge=INT32_MIN, le=INT32_MAX)
    description: str
    is_compliant: Optional[bool] = None
    findings: Optional[str] = None
    corrective_action: Optional[str] = None
    corrective_action_deadline: Optional[date] = None
    corrective_action_completed: bool = False
    notes: Optional[str] = None


class FacilityComplianceItemUpdate(BaseModel):
    checklist_id: Optional[str] = None
    # The update endpoint predated the sort_order rename (unlike create, which
    # FAC-46 made reachable for the first time); accept the previously
    # documented item_number key too, so an existing caller's PATCH payload
    # keeps applying instead of being silently dropped as an unknown field.
    sort_order: Optional[int] = Field(
        default=None,
        validation_alias=AliasChoices("sort_order", "item_number"),
        ge=INT32_MIN,
        le=INT32_MAX,
    )
    description: Optional[str] = None
    is_compliant: Optional[bool] = None
    findings: Optional[str] = None
    corrective_action: Optional[str] = None
    corrective_action_deadline: Optional[date] = None
    corrective_action_completed: Optional[bool] = None
    notes: Optional[str] = None


class FacilityComplianceItemResponse(UTCResponseBase):
    id: str
    organization_id: str
    checklist_id: str
    # Reads the ORM's item_number column but serializes as sortOrder,
    # matching the request-side field above and the frontend's ComplianceItem
    # type (facilitiesServices.ts) — see FacilityComplianceItemCreate.sort_order.
    sort_order: Optional[int] = Field(
        default=None, validation_alias="item_number", serialization_alias="sortOrder"
    )
    description: str
    is_compliant: Optional[bool] = None
    findings: Optional[str] = None
    corrective_action: Optional[str] = None
    corrective_action_deadline: Optional[date] = None
    corrective_action_completed: bool
    notes: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    model_config = _response_config


class FacilityMaintenancePageResponse(BaseModel):
    """A page of maintenance records plus the organization-wide match count."""

    items: List[FacilityMaintenanceResponse]
    total: int
    skip: int
    limit: int

    model_config = _response_config


class FacilityInspectionPageResponse(BaseModel):
    """A page of inspections plus the organization-wide match count."""

    items: List[FacilityInspectionResponse]
    total: int
    skip: int
    limit: int

    model_config = _response_config
