"""Request and response schemas for confirming past meeting attendance."""

from datetime import date, datetime
from typing import List, Literal, Optional
from uuid import UUID

from pydantic import BaseModel, Field, field_validator, model_validator

from app.models.meeting import MeetingType
from app.schemas.base import UTCResponseBase
from app.utils.minutes_names import MAX_TEXT

ReviewState = Literal["pending", "confirmed", "dismissed"]

# Far above any department's roll; bounds one request's work.
MAX_MEMBERS = 5_000


def _reason(value: str) -> str:
    value = value.strip()
    if len(value) < 5:
        raise ValueError("The reason must be at least 5 characters")
    return value


class PastMeetingSummary(UTCResponseBase):
    id: str
    title: str
    meeting_type: str
    meeting_date: date
    state: ReviewState
    present: int
    recorded: int
    imported: bool
    confirmed_by_name: Optional[str] = None
    confirmed_at: Optional[datetime] = None


class PastMeetingCounts(BaseModel):
    pending: int
    confirmed: int
    dismissed: int


class PastMeetingList(BaseModel):
    meetings: List[PastMeetingSummary]
    total: int
    counts: PastMeetingCounts


class PastMeetingPending(BaseModel):
    pending: int


class PastMeetingMember(BaseModel):
    user_id: str
    name: str
    present: bool
    excused: bool
    excused_reason: Optional[str] = None
    joined_after: bool = Field(
        False,
        description="The member's current membership began after the meeting, so "
        "it is not counted for or against them",
    )
    excused_by_request: bool = Field(
        False,
        description="The department approved a request excusing them, which "
        "applies whenever they are not marked present",
    )


class PastMeetingDetail(PastMeetingSummary):
    members: List[PastMeetingMember]
    may_excuse_self: bool
    approved: bool = Field(
        False, description="The meeting is approved, so it is reopened from Minutes"
    )


class PastMeetingCreate(BaseModel):
    meeting_date: date
    meeting_type: MeetingType = MeetingType.BUSINESS
    title: Optional[str] = Field(None, max_length=255)

    @field_validator("title")
    @classmethod
    def _blank_title(cls, value: Optional[str]) -> Optional[str]:
        return (value or "").strip() or None


class PastMeetingNames(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT)


class NameCandidate(BaseModel):
    user_id: str
    name: str


class PastMeetingName(BaseModel):
    """One pasted name. ``match`` is set only when it is certain."""

    text: str
    match: Optional[NameCandidate] = None
    candidates: List[NameCandidate] = Field(default_factory=list)


class PastMeetingNamesResult(BaseModel):
    names: List[PastMeetingName]


class PastMeetingExcusal(BaseModel):
    user_id: UUID
    reason: str = Field(..., max_length=500)

    _trimmed = field_validator("reason")(_reason)


class PastMeetingConfirm(BaseModel):
    """The whole roll: everyone named in neither list is absent."""

    present_user_ids: List[UUID] = Field(..., max_length=MAX_MEMBERS)
    excused: List[PastMeetingExcusal] = Field(
        default_factory=list, max_length=MAX_MEMBERS
    )

    @model_validator(mode="after")
    def _one_answer_each(self) -> "PastMeetingConfirm":
        excused = [e.user_id for e in self.excused]
        if len(set(excused)) != len(excused):
            raise ValueError("A member is excused more than once")
        if set(excused) & set(self.present_user_ids):
            raise ValueError("A member cannot be both present and excused")
        return self


class PastMeetingReopen(BaseModel):
    reason: str = Field(..., max_length=500)

    _trimmed = field_validator("reason")(_reason)
