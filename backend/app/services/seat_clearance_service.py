"""Who on a shift is medically cleared for the seat they hold (2026-12-14).

The answer behind the cleared / not-cleared badges on a shift's roster. It is
read only by the medical screening people (``medical_screening.view``), through
``GET /medical-screening/shifts/{shift_id}/clearance``; the roster responses
everyone else reads carry nothing about it.

Only seats the department marked as needing medical clearance are reported,
and only while enforcement is on: an ungated seat has nothing to show, and a
badge there would disclose a member's status for no scheduling purpose.
"""

from dataclasses import dataclass
from typing import Any, List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.training import ShiftAssignment
from app.services.medical_screening_service import MedicalScreeningService
from app.services.scheduling_module_config_service import (
    load_medical_clearance_rule,
)
from app.services.scheduling_service import SchedulingService


@dataclass(frozen=True)
class SeatClearance:
    assignment_id: str
    user_id: str
    position: str
    state: str


@dataclass(frozen=True)
class ShiftClearance:
    enforcement: str
    seats: List[SeatClearance]


async def shift_seat_clearance(
    db: AsyncSession, organization_id: Any, shift_id: Any
) -> Optional[ShiftClearance]:
    """The clearance of every member in a gated seat on the shift.

    ``None`` when the shift is not this department's. Graded on the shift's
    date, as the seat gate grades it, so a badge and a refusal never disagree.
    """
    scheduling = SchedulingService(db)
    shift = await scheduling.get_shift_by_id(shift_id, organization_id)
    if shift is None:
        return None
    enforcement, gated = await load_medical_clearance_rule(db, organization_id)
    if enforcement == "off" or not gated:
        return ShiftClearance(enforcement=enforcement, seats=[])

    rows = await db.execute(
        select(ShiftAssignment).where(
            ShiftAssignment.shift_id == str(shift.id),
            ShiftAssignment.organization_id == str(organization_id),
            ShiftAssignment.user_id.isnot(None),
            ShiftAssignment.assignment_status.notin_(
                SchedulingService.INACTIVE_ASSIGNMENT_STATUSES
            ),
        )
    )
    held = [
        assignment
        for assignment in rows.scalars().all()
        if str(getattr(assignment.position, "value", assignment.position) or "")
        .strip()
        .casefold()
        in gated
    ]
    if not held:
        return ShiftClearance(enforcement=enforcement, seats=[])

    states = await MedicalScreeningService(db).duty_clearance(
        str(organization_id),
        sorted({str(a.user_id) for a in held}),
        as_of=shift.shift_date,
    )
    return ShiftClearance(
        enforcement=enforcement,
        seats=[
            SeatClearance(
                assignment_id=str(a.id),
                user_id=str(a.user_id),
                position=str(getattr(a.position, "value", a.position)),
                state=states[str(a.user_id)],
            )
            for a in held
            if str(a.user_id) in states
        ],
    )
