"""
Schemas for Scheduling Module Configuration (department-wide shift settings)

The wire shape mirrors the frontend's ``ShiftSettings`` interface exactly
(camelCase via ``to_camel``), so the settings that previously round-tripped
through localStorage round-trip through the API unchanged.
"""

from typing import Dict, List, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

from app.services.qualification_service import (
    MAX_QUALIFICATION_CODE_LENGTH,
    QUALIFICATIONS,
    is_built_in_seat,
    is_department_code,
    known_qualification_codes,
)
from app.utils.positions import SEAT_NAME_MAX_LENGTH, training_seat_base

_camel_config = ConfigDict(
    from_attributes=True, alias_generator=to_camel, populate_by_name=True
)


class CustomPositionSchema(BaseModel):
    model_config = _camel_config

    value: str = Field(..., min_length=1, max_length=100)
    label: str = Field(..., min_length=1, max_length=100)
    # A seat that drives the apparatus gets the same EVOC check as the built-in
    # driver seat. Optional so a payload saved before the flag still validates.
    drives_apparatus: bool = False
    # Certifications that clear a member for this seat, as qualification codes
    # (``QUALIFICATIONS``). Optional for the same reason as the flag above; an
    # entry without it is a seat no certification confers.
    qualifications: List[str] = Field(default_factory=list, max_length=50)

    @field_validator("value")
    @classmethod
    def _not_a_built_in_seat(cls, value: str) -> str:
        """Refuse a seat that takes a built-in seat's name.

        Owner decision, 2026-12-11. An entry valued "officer" is the
        officer's seat to everything that reads seats, so the certifications
        ticked on it would decide who may ride as the officer -- from a
        screen that is for naming the department's own seats.
        """
        if is_built_in_seat(value):
            raise ValueError(
                f"'{value.strip()}' is one of the built-in seats. Give the "
                "department's own seat a name of its own."
            )
        return value

    @field_validator("qualifications")
    @classmethod
    def _known_qualifications(cls, codes: List[str]) -> List[str]:
        """Refuse a code nobody defined, then settle the canonical shape.

        A built-in code is checked here. One with the shape of a department's
        own (``dept_…``) is let through for
        ``SchedulingModuleConfigService.update_settings`` to check, because
        "this department defined it" needs the database -- and anything else
        would confer nothing and save as a promise that never applies
        (Pitfall #19).
        """
        cleaned = {c.strip() for c in codes}
        department = {c for c in cleaned if is_department_code(c)}
        unknown = sorted(cleaned - set(QUALIFICATIONS) - department)
        if unknown:
            raise ValueError(
                f"Unknown qualification: {', '.join(unknown)}. "
                f"Known: {', '.join(sorted(QUALIFICATIONS))}, and the "
                "qualifications this department has defined."
            )
        return known_qualification_codes(codes, department)


class ApparatusTypeDefaultsSchema(BaseModel):
    model_config = _camel_config

    positions: List[str] = Field(..., max_length=50)
    min_staffing: int = Field(..., ge=0, le=100)


class ResourceTypeDefaultsSchema(BaseModel):
    model_config = _camel_config

    positions: List[str] = Field(..., max_length=50)
    label: str = Field(..., min_length=1, max_length=100)


class ShiftSettingsSchema(BaseModel):
    """The full department-wide shift settings object.

    Used both as the PUT body and as the ``settings`` half of the GET
    response. All fields are required on purpose: the settings panel owns
    every field and sends the whole object on each save (see CLAUDE.md
    Pitfall #1 — an omitted field on an update silently keeps its stale
    value), so a partial-update schema would only invite that bug back.
    """

    model_config = _camel_config

    default_duration_hours: float = Field(..., gt=0, le=168)
    default_min_staffing: int = Field(..., ge=0, le=100)
    require_assignment_confirmation: bool
    overtime_threshold_hours_per_week: float = Field(..., ge=0, le=336)
    enabled_positions: List[str] = Field(..., max_length=100)
    custom_positions: List[CustomPositionSchema] = Field(..., max_length=100)
    apparatus_type_defaults: Dict[str, ApparatusTypeDefaultsSchema]
    resource_type_defaults: Dict[str, ResourceTypeDefaultsSchema]
    # Seat -> the qualification that makes a member its trainer (owner
    # decision, 2026-12-11). A seat left out has no trainer rule. Keys are
    # seat names, not field names, so they are not camel-cased.
    trainer_qualifications: Dict[str, str] = Field(..., max_length=200)
    # The seats a member must be medically cleared for duty to take, and how
    # strictly (owner decisions, 2026-12-14). Off by default.
    medical_clearance_positions: List[str] = Field(..., max_length=200)
    medical_clearance_enforcement: Literal["off", "warn", "block"]

    @field_validator("medical_clearance_positions")
    @classmethod
    def _clearance_seats(cls, seats: List[str]) -> List[str]:
        """Trim, drop repeats, and refuse a training seat.

        A training seat is a trainee's place beside the crew and is never
        gated, so listing one would read as a rule that does nothing.
        """
        cleaned: List[str] = []
        seen: set[str] = set()
        for seat in seats:
            name = seat.strip()
            if not name or len(name) > SEAT_NAME_MAX_LENGTH:
                raise ValueError("A seat's name is 1 to 100 characters.")
            if training_seat_base(name) is not None:
                raise ValueError(
                    f"'{name}' is a training seat, which never needs medical "
                    "clearance. Mark the seat it trains for instead."
                )
            if name.casefold() not in seen:
                seen.add(name.casefold())
                cleaned.append(name)
        return cleaned

    @field_validator("trainer_qualifications")
    @classmethod
    def _known_trainer_cards(cls, cards: Dict[str, str]) -> Dict[str, str]:
        """Refuse a seat or a card that cannot be one, and trim both.

        Whether a seat is the department's, and whether a department-shaped
        code is one it defined, need the database:
        ``SchedulingModuleConfigService.update_settings`` settles those.
        """
        cleaned: Dict[str, str] = {}
        for seat, code in cards.items():
            name, card = seat.strip(), code.strip()
            if not name or len(name) > SEAT_NAME_MAX_LENGTH:
                raise ValueError("A seat's name is 1 to 100 characters.")
            if training_seat_base(name) is not None:
                raise ValueError(
                    f"'{name}' is a training seat. A trainer card goes on the "
                    "seat it trains for."
                )
            if card not in QUALIFICATIONS and not is_department_code(card):
                raise ValueError(
                    f"Unknown qualification: {card[:MAX_QUALIFICATION_CODE_LENGTH]}. "
                    "A trainer card is one of the built-in qualifications or "
                    "one this department has defined."
                )
            cleaned[name] = card
        return cleaned


class ShiftSettingsResponse(BaseModel):
    """GET response: effective settings plus whether the org has saved any.

    ``stored`` is False until the organization saves settings for the first
    time — the frontend uses it to run its one-time localStorage migration.
    """

    model_config = _camel_config

    settings: ShiftSettingsSchema
    stored: bool
    updated_by: Optional[str] = None
