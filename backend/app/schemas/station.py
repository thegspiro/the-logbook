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
    card_sign_in: bool = True
    show_check_in: bool = False


class StationUpdate(RefusesNull):
    null_refused = frozenset({"name", "areas", "card_sign_in", "show_check_in"})

    name: Optional[StationName] = None
    areas: Optional[Areas] = None
    location_id: Optional[str] = Field(None, max_length=36)
    card_sign_in: Optional[bool] = None
    show_check_in: Optional[bool] = None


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
    card_sign_in: bool
    show_check_in: bool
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
    # Whether the screen offers "Use my card instead".
    card_sign_in: bool = False
    # Whether to ask for the room's open events too.
    show_check_in: bool = False


class RoomEventResponse(UTCResponseBase):
    event_id: str
    event_name: str
    start_datetime: datetime
    end_datetime: datetime
    # Changes every minute; a scan without a current one cannot check in.
    check_in_code: str
    # The room's display code, which a guest's own link carries. Only for an
    # event that lets guests sign themselves in.
    guest_display_code: Optional[str] = None


class RoomCheckInResponse(BaseModel):
    events: list[RoomEventResponse]
    # Nobody is signed in, so the screen has no other way to know it.
    timezone: Optional[str] = None


class SignInCodeResponse(BaseModel):
    code: str
    refresh_in: int


class CardSignIn(BaseModel):
    # Whatever the reader typed: the code on an ID card or a chip's number.
    card: str = Field(..., min_length=1, max_length=100)
    pin: str = Field(..., min_length=1, max_length=20)


class StationPinSet(BaseModel):
    pin: str = Field(..., min_length=1, max_length=20)


class StationPinResponse(UTCResponseBase):
    # "none", "on", or "off" after too many wrong tries.
    state: str
    set_at: Optional[datetime] = None
    # False where no station opens with a card, so a PIN would do nothing.
    stations_take_cards: bool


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
