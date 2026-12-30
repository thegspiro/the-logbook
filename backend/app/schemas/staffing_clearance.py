"""Request and response shapes for a member's clearance to staff."""

from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, Field, field_validator

from app.models.staffing_hold import HoldReason, HoldState
from app.schemas.base import UTCResponseBase
from app.services.clearance_policy import ClearanceActivity, ClearanceReason

NOTE_MAX_LENGTH = 2000


class ClearanceHoldCreate(BaseModel):
    """Mark the member not cleared, from now, for one reason."""

    reason: HoldReason
    #: Emailed to the member word for word, so it is never optional.
    note: str = Field(min_length=1, max_length=NOTE_MAX_LENGTH)

    @field_validator("note")
    @classmethod
    def _note_says_something(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Say why, so the member can be told.")
        return value.strip()


class ClearanceHoldEnd(BaseModel):
    note: Optional[str] = Field(default=None, max_length=NOTE_MAX_LENGTH)


class ClearanceHoldResponse(UTCResponseBase):
    id: str
    reason: HoldReason
    state: HoldState
    note: Optional[str] = None
    effective_at: Optional[datetime] = None
    placed_by_name: Optional[str] = None
    ended_at: Optional[datetime] = None
    ended_by_name: Optional[str] = None
    end_note: Optional[str] = None


class ClearanceResponse(BaseModel):
    #: False for a member who is not operational and whom nothing holds: there
    #: is nothing to clear.
    applies: bool
    cleared: bool
    #: False when the viewer may know only that the member is not cleared.
    #: ``reasons``, ``leave_*`` and ``holds`` are then empty, not merely blank.
    can_see_reason: bool
    #: Whether the viewer may end a reason, and whether they may add one. They
    #: differ for a member held when they left the operational class.
    can_change: bool
    can_add: bool
    reasons: List[ClearanceReason] = Field(default_factory=list)
    #: What the department stops for these reasons, crew seats aside.
    stops: List[ClearanceActivity] = Field(default_factory=list)
    leave_start: Optional[date] = None
    #: Null with ``leave_start`` set means the leave has no end date.
    leave_end: Optional[date] = None
    holds: List[ClearanceHoldResponse] = Field(default_factory=list)


class ClearanceChangeResponse(BaseModel):
    clearance: ClearanceResponse
    #: Whether the member's email went out, so the officer knows to tell them
    #: in person when it did not.
    email_sent: bool
    shifts_released: int = 0
