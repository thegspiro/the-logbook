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
    #: Placed by the rule for new members, so no officer is named.
    automatic: bool = False
    ended_at: Optional[datetime] = None
    ended_by_name: Optional[str] = None
    end_note: Optional[str] = None
    #: What lapsed, for a hold that came from a lapse.
    label: Optional[str] = None
    #: The lapse behind it was fixed; an officer has yet to confirm.
    fixed_at: Optional[datetime] = None


class ClearanceLapseResponse(UTCResponseBase):
    """Something the member is about to be, or could be, marked for. They are
    still cleared."""

    id: str
    state: HoldState
    #: Generic for a screening unless the viewer may see screenings.
    label: str
    lapses_on: Optional[date] = None
    #: Null means the member has not been told, so it cannot be proposed.
    warned_at: Optional[datetime] = None
    grace_ends_on: Optional[date] = None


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
    lapses: List[ClearanceLapseResponse] = Field(default_factory=list)


class ClearanceChangeResponse(BaseModel):
    clearance: ClearanceResponse
    #: Whether the member's email went out, so the officer knows to tell them
    #: in person when it did not.
    email_sent: bool
    shifts_released: int = 0


class ClearanceDecisionNote(BaseModel):
    note: Optional[str] = Field(default=None, max_length=NOTE_MAX_LENGTH)


class ClearanceWaitingItem(UTCResponseBase):
    """One lapse or hold on the confirming officers' list."""

    hold_id: str
    reason: HoldReason
    state: HoldState
    label: Optional[str] = None
    lapses_on: Optional[date] = None
    warned_at: Optional[datetime] = None
    grace_ends_on: Optional[date] = None
    effective_at: Optional[datetime] = None
    fixed_at: Optional[datetime] = None


class ClearanceWaitingMember(BaseModel):
    user_id: str
    member_name: str
    #: Shifts they would be taken off if marked not cleared now.
    future_shifts: int
    #: Everything that held them is fixed, so an officer can clear them.
    ready: bool
    #: False for the viewer's own entry: somebody else decides it.
    can_decide: bool
    items: List[ClearanceWaitingItem]


class ClearanceWaitingResponse(BaseModel):
    members: List[ClearanceWaitingMember]
