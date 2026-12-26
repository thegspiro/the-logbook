"""Schemas for the earlier offices and committee seats entered by hand."""

from datetime import date
from typing import Literal, Optional

from pydantic import BaseModel, Field, model_validator

from app.models.history import DatePrecision


class PastPositionWrite(BaseModel):
    """One earlier position, sent whole on add and on every correction.

    Either ``position_id``, for one the department still has, or ``name`` and
    ``kind``, for a title it no longer has.
    """

    position_id: Optional[str] = Field(None, max_length=36)
    name: Optional[str] = Field(None, max_length=100)
    kind: Optional[Literal["office", "committee"]] = None
    started_on: date
    started_precision: DatePrecision = DatePrecision.DAY
    started_circa: bool = False
    ended_on: date
    ended_precision: DatePrecision = DatePrecision.DAY
    ended_circa: bool = False

    @model_validator(mode="after")
    def _names_one_position(self) -> "PastPositionWrite":
        self.name = " ".join((self.name or "").split()) or None
        if self.position_id:
            return self
        if not self.name:
            raise ValueError("Choose a position or enter its name")
        if self.kind is None:
            raise ValueError("Say whether this was an office or a committee")
        return self


class PastPositionOption(BaseModel):
    id: str
    name: str
    kind: str
