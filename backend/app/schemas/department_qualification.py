"""Schemas for the qualification catalogue and a department's own entries.

snake_case on the wire, matching the member-qualification schemas beside it.
"""

from typing import List, Optional

from pydantic import BaseModel, Field, field_validator


class DepartmentQualificationWrite(BaseModel):
    """Create or update one. Both fields are sent on every save: a blank
    description is an explicit null, not "unchanged"."""

    label: str = Field(..., min_length=1, max_length=100)
    description: Optional[str] = Field(None, max_length=2000)

    @field_validator("label")
    @classmethod
    def _clean_label(cls, v: str) -> str:
        cleaned = " ".join(v.split())
        if not cleaned:
            raise ValueError("A qualification needs a name")
        return cleaned

    @field_validator("description")
    @classmethod
    def _blank_description(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        return v.strip() or None


class DepartmentQualificationUpdate(DepartmentQualificationWrite):
    """Update one. ``description`` must be sent, null to clear it: a body
    that leaves it out is refused rather than read as "clear", so an empty
    update can never erase a saved description.

    ``label`` may be left out, and then the name is not touched. That is how
    the edit form saves a description when the name it was given cannot be
    used: sending back the name the form opened with would undo a rename
    somebody else made in the meantime. A label that is sent is a rename and
    is validated like any other.
    """

    label: Optional[str] = Field(None, min_length=1, max_length=100)  # type: ignore[assignment]
    description: Optional[str] = Field(..., max_length=2000)

    @field_validator("label")
    @classmethod
    def _clean_label(cls, v: Optional[str]) -> Optional[str]:  # type: ignore[override]
        if v is None:
            return None
        cleaned = " ".join(v.split())
        if not cleaned:
            raise ValueError("A qualification needs a name")
        return cleaned


class BuiltInQualification(BaseModel):
    code: str
    label: str
    positions: List[str]


class DepartmentQualification(BaseModel):
    id: str
    code: str
    label: str
    description: Optional[str] = None
    #: Members with it on record, lapsed grants included.
    holders: int
    #: Names of the department's seats that list it.
    seats: List[str]
    #: Names of the courses whose completion certifies it.
    courses: List[str]


class QualificationCatalogue(BaseModel):
    built_in: List[BuiltInQualification]
    department: List[DepartmentQualification]
