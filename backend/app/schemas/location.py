"""
Location Pydantic Schemas

Request and response schemas for location-related endpoints.
"""

from datetime import datetime
from typing import Optional
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.base import UTCResponseBase
from app.schemas.column_bounds import INT32_MAX


class LocationBase(BaseModel):
    """Base location schema"""

    name: str = Field(
        ...,
        min_length=1,
        max_length=200,
        description="Location name (e.g., Main Meeting Hall)",
    )
    description: Optional[str] = Field(
        None, description="Additional details about the location"
    )
    address: Optional[str] = Field(None, max_length=255, description="Street address")
    city: Optional[str] = Field(None, max_length=100, description="City")
    state: Optional[str] = Field(None, max_length=50, description="State/province")
    zip: Optional[str] = Field(None, max_length=20, description="ZIP/postal code")
    latitude: Optional[str] = Field(None, max_length=20, description="GPS latitude")
    longitude: Optional[str] = Field(None, max_length=20, description="GPS longitude")
    building: Optional[str] = Field(
        None, max_length=100, description="Building name or identifier"
    )
    floor: Optional[str] = Field(
        None, max_length=20, description="Floor number or name"
    )
    room_number: Optional[str] = Field(
        None, max_length=50, description="Room number or identifier"
    )
    capacity: Optional[int] = Field(
        None, ge=1, description="Maximum occupancy", le=INT32_MAX
    )
    facility_id: Optional[UUID] = Field(
        None, description="Link to Facility when Facilities module is enabled"
    )
    is_active: bool = Field(
        default=True, description="Whether location is available for events"
    )


class LocationCreate(LocationBase):
    """Schema for creating a new location"""

    # Spaces alone are not a name, and rooms are matched to a station by name.
    model_config = ConfigDict(str_strip_whitespace=True)


class LocationUpdate(BaseModel):
    """Schema for updating a location"""

    model_config = ConfigDict(str_strip_whitespace=True)

    name: Optional[str] = Field(None, min_length=1, max_length=200)
    description: Optional[str] = None
    address: Optional[str] = Field(None, max_length=255)
    city: Optional[str] = Field(None, max_length=100)
    state: Optional[str] = Field(None, max_length=50)
    zip: Optional[str] = Field(None, max_length=20)
    latitude: Optional[str] = Field(None, max_length=20)
    longitude: Optional[str] = Field(None, max_length=20)
    building: Optional[str] = Field(None, max_length=100)
    floor: Optional[str] = Field(None, max_length=20)
    room_number: Optional[str] = Field(None, max_length=50)
    capacity: Optional[int] = Field(None, ge=1, le=INT32_MAX)
    facility_id: Optional[UUID] = None
    is_active: Optional[bool] = None

    # `name` and `is_active` back NOT NULL columns. Optional here only means
    # "omittable" (exclude_unset lets the service leave them alone) — an
    # explicit `null` for either must be rejected at the schema boundary,
    # not left to reach update_location's setattr and 500 on the database's
    # own NOT NULL constraint.
    @model_validator(mode="after")
    def _reject_null_for_non_nullable_fields(self) -> "LocationUpdate":
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name cannot be cleared to null")
        if "is_active" in self.model_fields_set and self.is_active is None:
            raise ValueError("is_active cannot be cleared to null")
        return self


class LocationResponse(LocationBase):
    """Schema for location response"""

    id: UUID
    organization_id: UUID
    facility_room_id: Optional[UUID] = None
    display_code: Optional[str] = None
    nfc_badge_check_in_enabled: bool = False
    created_by: Optional[UUID] = None
    created_at: datetime
    updated_at: datetime

    model_config = ConfigDict(from_attributes=True)


class LocationListItem(UTCResponseBase):
    """Schema for location list items"""

    id: UUID
    organization_id: UUID
    name: str
    description: Optional[str] = None
    address: Optional[str] = None
    city: Optional[str] = None
    state: Optional[str] = None
    zip: Optional[str] = None
    building: Optional[str] = None
    floor: Optional[str] = None
    room_number: Optional[str] = None
    capacity: Optional[int] = None
    is_active: bool
    facility_id: Optional[UUID] = None
    facility_room_id: Optional[UUID] = None
    display_code: Optional[str] = None
    nfc_badge_check_in_enabled: bool = False
    created_at: Optional[datetime] = None
    updated_at: Optional[datetime] = None

    model_config = ConfigDict(from_attributes=True)


class LocationBadgeCheckInUpdate(BaseModel):
    """Turn member ID card taps on or off for one room's kiosk."""

    enabled: bool


class LocationDisplayInfo(BaseModel):
    """Information for location display screens (iPads, etc.)"""

    location_id: UUID
    location_name: str
    current_events: list = Field(
        default_factory=list, description="Events with active check-in windows"
    )
    has_overlap: bool = Field(
        default=False, description="Whether multiple events are overlapping"
    )
    # The kiosk runs unauthenticated, so it has no user profile to read the
    # department timezone from and would otherwise render these UTC datetimes
    # in whatever zone the tablet happens to be set to. Optional so an older
    # client simply keeps its previous fallback.
    timezone: str | None = Field(
        default=None,
        description="Organization IANA timezone for rendering the times above",
    )
    # Whether the kiosk should run its ID card reader: the room's own switch
    # and the department's NFC ID Cards integration, both on. Reported rather
    # than left for the kiosk to discover by tapping, so a room that is not
    # set up shows no reader prompt at all. Defaults off for older clients.
    badge_check_in_enabled: bool = Field(
        default=False,
        description="Whether this room's kiosk accepts member ID card taps",
    )

    model_config = ConfigDict(from_attributes=True)
