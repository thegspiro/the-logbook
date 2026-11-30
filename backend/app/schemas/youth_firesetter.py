"""Juvenile firesetter intervention cases (owner decisions, 2026-11-29).

snake_case on the wire, like the CRR module beside it. Codes are validated by
the service against the lists in ``app/models/youth_firesetter.py``.
"""

from datetime import date, datetime
from typing import List, Optional

from pydantic import BaseModel, Field

from app.schemas.base import UTCResponseBase

_NAME = Field(default=None, max_length=100)
_CONTACT = Field(default=None, max_length=255)


class YouthFiresetterCaseCreate(BaseModel):
    referred_on: date
    referral_source: str = Field(max_length=30)
    # A first name only: a surname is not part of the minimal case.
    child_first_name: Optional[str] = _NAME
    child_age: Optional[int] = Field(default=None, ge=0, le=17)
    guardian_name: Optional[str] = _NAME
    guardian_phone: Optional[str] = Field(default=None, max_length=40)
    guardian_email: Optional[str] = _CONTACT
    notes: Optional[str] = Field(default=None, max_length=2000)
    referred_on_to: str = Field(default="none", max_length=30)


class YouthFiresetterCaseUpdate(BaseModel):
    """Every field optional: an omitted key is left alone, null clears (pitfall #1).

    Closing takes ``status="closed"`` with ``closed_on`` and ``outcome``;
    reopening takes ``status="open"``, which clears both.
    """

    referred_on: Optional[date] = None
    referral_source: Optional[str] = Field(default=None, max_length=30)
    child_first_name: Optional[str] = _NAME
    child_age: Optional[int] = Field(default=None, ge=0, le=17)
    guardian_name: Optional[str] = _NAME
    guardian_phone: Optional[str] = Field(default=None, max_length=40)
    guardian_email: Optional[str] = _CONTACT
    notes: Optional[str] = Field(default=None, max_length=2000)
    referred_on_to: Optional[str] = Field(default=None, max_length=30)
    status: Optional[str] = Field(default=None, max_length=10)
    closed_on: Optional[date] = None
    outcome: Optional[str] = Field(default=None, max_length=30)


class YouthFiresetterSessionCreate(BaseModel):
    held_on: date
    minutes: Optional[int] = Field(default=None, ge=0, le=1440)
    delivered_by: Optional[str] = Field(default=None, max_length=36)


class YouthFiresetterSessionResponse(UTCResponseBase):
    id: str
    held_on: date
    minutes: Optional[int] = None
    delivered_by: Optional[str] = None
    delivered_by_name: Optional[str] = None


class YouthFiresetterCaseResponse(UTCResponseBase):
    id: str
    referred_on: date
    referral_source: str
    child_first_name: Optional[str] = None
    child_age: Optional[int] = None
    guardian_name: Optional[str] = None
    guardian_phone: Optional[str] = None
    guardian_email: Optional[str] = None
    notes: Optional[str] = None
    referred_on_to: str
    status: str
    closed_on: Optional[date] = None
    outcome: Optional[str] = None
    details_cleared: bool
    sessions: List[YouthFiresetterSessionResponse]
    created_at: datetime


class YouthFiresetterCaseListResponse(UTCResponseBase):
    items: List[YouthFiresetterCaseResponse]
    total: int


class YouthFiresetterOption(UTCResponseBase):
    value: str
    label: str


class YouthFiresetterMember(UTCResponseBase):
    id: str
    name: str


class YouthFiresetterFormOptions(UTCResponseBase):
    referral_sources: List[YouthFiresetterOption]
    referred_on_to: List[YouthFiresetterOption]
    outcomes: List[YouthFiresetterOption]
    members: List[YouthFiresetterMember]
    retention_months: int


class YouthFiresetterSettingsUpdate(BaseModel):
    retention_months: int = Field(ge=1, le=120)


class YouthFiresetterSettingsResponse(UTCResponseBase):
    retention_months: int
