"""
Schemas for the tiers an officer confirms.
"""

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator

from app.schemas.base import UTCResponseBase


def _blank_note_is_none(value: object) -> object:
    if isinstance(value, str):
        return value.strip() or None
    return value


class TierDeferralInfo(UTCResponseBase):
    """Who said "Not now", when, and why."""

    note: str | None = None
    # None once the officer's account is gone.
    by_name: str | None = None
    deferred_at: datetime


class TierAdvancement(BaseModel):
    """A member who meets a tier that needs confirming."""

    user_id: str
    name: str
    membership_number: str | None = None
    current_tier: str
    tier_id: str
    tier_name: str
    years_required: int
    credited_years: int
    # What the tier asks for beside the years, and what the member has. The
    # member's figures are None when the tier asks for neither.
    hours_required: int | None = None
    calls_required: int | None = None
    criteria_match: Literal["all", "any"] = "all"
    credited_hours: float | None = None
    credited_calls: int | None = None
    hire_date: date | None = None
    deferral: TierDeferralInfo | None = None


class TierAdvancementsResponse(BaseModel):
    # The department's today, the latest date a tier can be granted on.
    as_of: date
    # Whether any tier on the ladder needs confirming, so an empty list can
    # say which of the two reasons it is empty for.
    has_confirmed_tier: bool
    members: list[TierAdvancement]


class TierConfirmRequest(BaseModel):
    tier_id: str = Field(min_length=1, max_length=50)
    granted_on: date
    note: str | None = Field(None, max_length=500)

    _blank_note = field_validator("note", mode="before")(_blank_note_is_none)


class TierDeferRequest(BaseModel):
    tier_id: str = Field(min_length=1, max_length=50)
    note: str | None = Field(None, max_length=500)

    _blank_note = field_validator("note", mode="before")(_blank_note_is_none)


class TierConfirmResponse(BaseModel):
    user_id: str
    previous_tier: str
    new_tier: str
    granted_on: date
