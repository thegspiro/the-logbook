"""
Imported sign-up review schemas.

snake_case on the wire, like the historical import these sign-ups come from.
"""

from datetime import datetime
from typing import List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, field_validator

from app.schemas.base import UTCResponseBase

# The most sign-ups one bulk answer settles: a page of the list, twice over.
MAX_BULK = 100
_NOTE_MAX = 500


class SignupReviewItem(UTCResponseBase):
    id: str
    kind: Literal["shift", "event"]
    status: Literal["open", "matched", "recorded", "absent", "covered", "dismissed"]
    member_id: str
    member: str
    activity: str
    title: str
    starts_at: datetime
    ends_at: datetime
    # False when the import gave only the date, so the times are fillers.
    has_times: bool
    shift_id: Optional[str] = None
    event_id: Optional[str] = None
    # What recorded time backs a matched sign-up: shift_attendance,
    # external_shift_hours, admin_hours_entry or training_record.
    matched_kind: Optional[str] = None
    covered_by: Optional[str] = None
    note: Optional[str] = None
    resolved_by: Optional[str] = None
    resolved_at: Optional[datetime] = None


class SignupReviewMember(BaseModel):
    id: str
    name: str


class SignupReviewPage(BaseModel):
    items: List[SignupReviewItem]
    total: int
    # How many more match but are older than the 18 months shown by default.
    older: int
    members: List[SignupReviewMember]


class SignupReviewNote(BaseModel):
    note: Optional[str] = Field(None, max_length=_NOTE_MAX)


class SignupReviewRecord(SignupReviewNote):
    start_at: datetime
    end_at: datetime

    @field_validator("start_at", "end_at")
    @classmethod
    def _names_its_zone(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            raise ValueError("Include the time zone with the time.")
        return value


class SignupReviewCovered(SignupReviewNote):
    covered_by_user_id: UUID


class SignupReviewBulk(SignupReviewNote):
    ids: List[UUID] = Field(..., min_length=1, max_length=MAX_BULK)
    action: Literal["absent", "dismiss"]


class SignupReviewChanged(BaseModel):
    # Sign-ups this request settled. Fewer than were sent when another officer
    # had already settled some.
    changed: int
