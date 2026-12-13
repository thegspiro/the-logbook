"""Schemas for qualifications entered directly on a member's record.

snake_case on the wire, matching the member-service schemas beside it.
"""

from datetime import date, datetime
from typing import List, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

from app.schemas.base import UTCResponseBase


class MemberQualificationUpsert(BaseModel):
    """Record or correct one qualification. Every field is sent on every save:
    a blank date is an explicit null (no bound at that end), not "unchanged"."""

    granted_on: Optional[date] = None
    expires_on: Optional[date] = None
    notes: Optional[str] = Field(None, max_length=2000)

    @field_validator("notes")
    @classmethod
    def _blank_notes(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return v.strip() or None

    @model_validator(mode="after")
    def _check_window(self) -> "MemberQualificationUpsert":
        if self.granted_on and self.expires_on and self.expires_on < self.granted_on:
            raise ValueError("expires_on cannot be before granted_on")
        return self


class MemberQualificationRemoval(BaseModel):
    """What may accompany a removal. Sent in the body, not the address: a
    reason is about a named member, and the address is what access logs keep."""

    reason: Optional[str] = Field(None, max_length=500)

    @field_validator("reason")
    @classmethod
    def _blank_reason(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return v.strip() or None


class MemberQualificationResponse(UTCResponseBase):
    id: str
    user_id: str
    qualification_code: str
    label: str
    positions: List[str]
    granted_on: Optional[date] = None
    expires_on: Optional[date] = None
    notes: Optional[str] = None
    source: Literal["manual", "training_record"]
    in_force: bool
    #: One the department defined for itself, rather than a built-in one.
    department_defined: bool = False
    #: On a card entered by hand: whether completed training also supports
    #: it, and for which dates. The card is in force while either its own
    #: window or this one is.
    training_supported: bool = False
    training_granted_on: Optional[date] = None
    training_expires_on: Optional[date] = None
    #: An officer withdrew a card completed training earned. It stays on
    #: record and counts for nothing until an officer restores it.
    withdrawn: bool = False
    withdrawn_at: Optional[datetime] = None
    withdrawn_by_name: Optional[str] = None
    withdrawn_reason: Optional[str] = None


class QualificationImportRow(BaseModel):
    row: int
    user_id: str
    member_name: str
    qualification_code: str
    label: str
    granted_on: Optional[date] = None
    expires_on: Optional[date] = None
    action: Literal["create", "update"]


class QualificationImportError(BaseModel):
    row: int
    message: str


class MemberQualificationImportResponse(BaseModel):
    dry_run: bool
    total_rows: int
    valid_rows: int
    imported: int
    #: A digest of what this result would write. Sent back with the
    #: confirmation so that nothing the preview did not show is written.
    preview_token: str
    rows: List[QualificationImportRow]
    errors: List[QualificationImportError]
