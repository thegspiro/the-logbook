"""Responses for event count requirement progress.

snake_case on the wire, like the admin hours compliance items these sit
beside on the member's profile.
"""

from datetime import date, datetime
from typing import Dict, List, Literal, Optional

from pydantic import BaseModel

from app.schemas.base import UTCResponseBase

#: ``met``: the member checked in to enough events. ``in_progress``: not yet,
#: and the period is still open. ``not_met``: the period ended short.
#: ``not_applicable``: the member joined after the period ended, so owes none.
EventCountStatus = Literal["met", "in_progress", "not_met", "not_applicable"]

#: How each status reads in reports, exports and evaluations; the member's
#: profile card spells the same words.
EVENT_COUNT_STATUS_LABELS: Dict[str, str] = {
    "met": "Met",
    "in_progress": "In progress",
    "not_met": "Not met",
    "not_applicable": "Not required",
}


class CountedEvent(UTCResponseBase):
    """An event that counted toward a requirement."""

    event_id: str
    title: str
    start_datetime: datetime
    event_type: str
    custom_category: Optional[str] = None


class EventCountProgress(BaseModel):
    """One member's standing on one requirement for one period."""

    requirement_id: str
    name: str
    event_types: List[str]
    custom_categories: List[str]
    period: str
    period_start: date
    period_end: date
    required_count: int
    # The count this member owes: required_count, or less when they joined
    # after the period began and the requirement prorates.
    target: int
    prorated: bool
    attended_count: int
    status: EventCountStatus
    profile_name: str
    events: List[CountedEvent]


class EventCountRosterRow(BaseModel):
    user_id: str
    name: str
    target: int
    prorated: bool
    attended_count: int
    status: EventCountStatus
    events: List[CountedEvent]


class EventCountRequirementOption(BaseModel):
    """A requirement an officer can open a roster for."""

    requirement_id: str
    name: str
    profile_name: str
    required_count: int
    period: str


class EventCountRoster(BaseModel):
    requirement_id: str
    name: str
    profile_name: str
    event_types: List[str]
    custom_categories: List[str]
    period: str
    period_start: date
    period_end: date
    required_count: int
    met_count: int
    rows: List[EventCountRosterRow]
