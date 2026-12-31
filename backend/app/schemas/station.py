"""Request and response schemas for shared stations."""

from datetime import datetime
from typing import Annotated, Optional

from pydantic import BaseModel, Field, StringConstraints

from app.schemas.base import RefusesNull, UTCResponseBase

StationName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]
# Typed with or without the dash the screen shows.
SetupCode = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=8, max_length=12)
]
Areas = Annotated[list[Annotated[str, Field(max_length=40)]], Field(max_length=20)]


class StationCreate(BaseModel):
    setup_code: SetupCode
    name: StationName
    areas: Areas
    location_id: Optional[str] = Field(None, max_length=36)


class StationUpdate(RefusesNull):
    null_refused = frozenset({"name", "areas"})

    name: Optional[StationName] = None
    areas: Optional[Areas] = None
    location_id: Optional[str] = Field(None, max_length=36)


class StationConnect(BaseModel):
    setup_code: SetupCode


class StationAreaResponse(BaseModel):
    key: str
    label: str
    description: str
    # False when the department has the area's module switched off.
    available: bool


class StationResponse(UTCResponseBase):
    id: str
    name: str
    areas: list[str]
    location_id: Optional[str] = None
    location_name: Optional[str] = None
    is_active: bool
    # False while a setup code has been accepted but the screen has not
    # collected its secret yet.
    device_connected: bool
    last_seen_at: Optional[datetime] = None
    last_used_at: Optional[datetime] = None
    signed_in_name: Optional[str] = None
    signed_in_since: Optional[datetime] = None


class SetupCodeResponse(BaseModel):
    code: str
    # Seconds rather than a time: a Pi has no clock battery, so its clock can
    # be wrong until it reaches the network.
    expires_in: int


class SetupStatusResponse(BaseModel):
    # "waiting", "ready" (this response carried the device cookie) or "expired"
    state: str
    station_name: Optional[str] = None


class DeviceStatusResponse(BaseModel):
    # "unregistered", "off", "waiting", "claimed" or "approved"
    state: str
    station_name: Optional[str] = None
    # The idle limit of a session here. The Pi's launcher reads it to tell when
    # a page left from before an outage can no longer be in use.
    idle_seconds: int


class SignInCodeResponse(BaseModel):
    code: str
    refresh_in: int


class StationClaim(BaseModel):
    code: str = Field(..., min_length=1, max_length=100)


class ClaimedStationResponse(BaseModel):
    # None when this phone holds no code that can still be approved.
    station_name: Optional[str] = None


class StationSessionResponse(UTCResponseBase):
    id: str
    station_name: str
    since: datetime


class ReturnPoint(BaseModel):
    path: str = Field(..., max_length=2000)
