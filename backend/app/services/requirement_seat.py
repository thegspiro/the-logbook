"""Which requirements may count time in one seat, and the stored form of it.

A shift-credited Hours or Shifts requirement may be limited to one seat
(``TrainingRequirement.credited_seat``, owner decisions 2026-11-26): only the
shifts the member held that seat on count. Every other requirement grades
from training records, evaluations or sessions, none of which has a seat.
"""

from typing import Any, Dict, Iterable, Optional

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.training import RequirementType
from app.services.scheduling_module_config_service import department_seat_labels
from app.services.training_compliance import counts_shift_attendance
from app.utils.positions import canonical_position, position_label

SEAT_LIMIT_MESSAGE = (
    "Only a shift-credited Hours or Shifts requirement can count time in one seat"
)

_SEAT_CREDITED_TYPES = frozenset(
    {RequirementType.HOURS.value, RequirementType.SHIFTS.value}
)


def _type_value(requirement: Any) -> Optional[str]:
    value = getattr(requirement, "requirement_type", None)
    value = getattr(value, "value", value)
    return str(value) if value is not None else None


def seat_limit_allowed(requirement: Any) -> bool:
    """Whether ``requirement`` grades from shifts worked, so a seat applies.

    ``shift_credited`` may still be unset on a requirement not yet flushed;
    the model then defaults it on for SHIFTS only, and so does this.
    """
    kind = _type_value(requirement)
    if kind not in _SEAT_CREDITED_TYPES:
        return False
    credited = getattr(requirement, "shift_credited", None)
    if credited is None:
        return kind == RequirementType.SHIFTS.value
    return credited is True


def settle_credited_seat(requirement: Any, *, sent: bool) -> None:
    """Store ``credited_seat`` as ``canonical_position`` settles it.

    A seat the caller sent (``sent``) on a requirement that cannot take one
    is refused with ``ValueError``, so the officer learns it would do
    nothing. A seat already stored on a requirement an edit has just made
    ineligible (a type change, shift credit turned off) is cleared instead:
    it would otherwise sit there unread, as a stale ``due_date`` would.
    """
    seat = getattr(requirement, "credited_seat", None)
    if seat is None:
        return
    cleaned = canonical_position(str(seat))
    if not cleaned:
        requirement.credited_seat = None
        return
    if not seat_limit_allowed(requirement):
        if sent:
            raise ValueError(SEAT_LIMIT_MESSAGE)
        requirement.credited_seat = None
        return
    requirement.credited_seat = cleaned


def credited_seat_of(requirement: Any) -> Optional[str]:
    """The seat the training screens count ``requirement``'s time in.

    None when they count any seat. That includes a seat-limited Hours
    requirement: its seat is applied by Scheduling's Shift Compliance report,
    the only grader handed shift hours, while My Training and the compliance
    matrix grade it from training records, which hold no seat. Naming the seat
    beside those totals would describe a rule they were not counted by.
    """
    seat = getattr(requirement, "credited_seat", None)
    if not seat or not counts_shift_attendance(requirement):
        return None
    return str(seat)


async def credited_seat_labels(
    db: AsyncSession, organization_id: Any, requirements: Iterable[Any]
) -> Dict[str, str]:
    """How each seat-limited requirement's seat reads, by requirement id.

    A member reading "3 of 12 shifts" beside twenty shifts worked needs to
    see that only one seat counts, in the words the department uses for it,
    so the label comes from the department's own Position Names. Nothing is
    read when no requirement is limited to a seat.
    """
    seated = {
        str(req.id): seat
        for req in requirements
        if (seat := credited_seat_of(req)) is not None
    }
    if not seated:
        return {}
    names = await department_seat_labels(db, organization_id)
    return {req_id: position_label(seat, names) for req_id, seat in seated.items()}
