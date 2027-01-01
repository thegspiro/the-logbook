"""Move the schedule off a setup record once the real apparatus exists.

First-time setup writes ``BasicApparatus`` rows, and templates made before the
vehicle is added to the Apparatus module name them. Both records then describe
one vehicle, and every shift from those templates went on reading the setup
record's seats while the department edited the other (owner decision,
2027-01-01).
"""

import copy
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Optional

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.apparatus import Apparatus
from app.models.training import (
    BasicApparatus,
    Shift,
    ShiftPreWorkSession,
    ShiftTemplate,
    StandingShiftClaim,
)
from app.utils.positions import normalize_stored_positions


@dataclass(frozen=True)
class SetupSwitch:
    """What moved from the setup record to the apparatus."""

    templates: int
    shifts: int
    standing_shifts: int


def _unit_key(unit_number: Optional[str]) -> str:
    return (unit_number or "").strip().casefold()


async def switch_from_setup_records(
    db: AsyncSession,
    apparatus: Apparatus,
    organization_id: str,
    switched_by: str,
) -> Optional[SetupSwitch]:
    """Point templates, standing shifts and upcoming shifts at ``apparatus``
    instead of any setup record with its unit number, and retire that record.
    ``None`` when there was nothing to move or retire.

    Records already retired are read too: a shift form left open across the
    switch still saves the old id, and the next save here collects it.

    A shift that has started keeps the record it ran on. Patterns need nothing:
    they take the vehicle from their template. Flushes without committing, so
    the move lands with the apparatus or not at all.
    """
    if apparatus.is_archived or not _unit_key(apparatus.unit_number):
        return None

    records = (
        await db.execute(
            select(BasicApparatus)
            .where(BasicApparatus.organization_id == organization_id)
            .with_for_update()
        )
    ).scalars()
    setup = {
        str(row.id): row
        for row in records
        if _unit_key(row.unit_number) == _unit_key(apparatus.unit_number)
    }
    if not setup:
        return None

    apparatus_id = str(apparatus.id)
    templates = list(
        (
            await db.execute(
                select(ShiftTemplate).where(
                    ShiftTemplate.organization_id == organization_id,
                    ShiftTemplate.apparatus_id.in_(setup),
                )
            )
        ).scalars()
    )
    shifts = list(
        (
            await db.execute(
                select(Shift).where(
                    Shift.organization_id == organization_id,
                    Shift.apparatus_id.in_(setup),
                    Shift.start_time > datetime.now(timezone.utc),
                )
            )
        ).scalars()
    )
    for template in templates:
        _keep_crew(template, setup[str(template.apparatus_id)])
        template.apparatus_id = apparatus_id
    for shift in shifts:
        _keep_crew(shift, setup[str(shift.apparatus_id)])
        shift.apparatus_id = apparatus_id

    if shifts:
        await db.execute(
            update(ShiftPreWorkSession)
            .where(
                ShiftPreWorkSession.organization_id == organization_id,
                ShiftPreWorkSession.shift_id.in_([str(s.id) for s in shifts]),
                ShiftPreWorkSession.apparatus_id.in_(setup),
            )
            .values(apparatus_id=apparatus_id)
            .execution_options(synchronize_session=False)
        )
    claims = list(
        (
            await db.execute(
                select(StandingShiftClaim).where(
                    StandingShiftClaim.organization_id == organization_id,
                    StandingShiftClaim.apparatus_id.in_(setup),
                    StandingShiftClaim.is_active.is_(True),
                )
            )
        ).scalars()
    )
    active = [record for record in setup.values() if record.is_active]
    if not (active or templates or shifts or claims):
        return None

    for claim in claims:
        claim.apparatus_id = apparatus_id

    for record in active:
        record.is_active = False
    await db.flush()

    switch = SetupSwitch(
        templates=len(templates), shifts=len(shifts), standing_shifts=len(claims)
    )
    await log_audit_event(
        db=db,
        event_type="apparatus_setup_record_switched",
        event_category="apparatus",
        severity="info",
        event_data={
            "apparatus_id": apparatus_id,
            "setup_record_ids": sorted(setup),
            "templates": switch.templates,
            "shifts": switch.shifts,
            "standing_shifts": switch.standing_shifts,
        },
        user_id=str(switched_by),
        organization_id=organization_id,
    )
    return switch


def _keep_crew(row: ShiftTemplate | Shift, record: BasicApparatus) -> None:
    """Write down the seats and minimum a shift or template was reading from
    the setup record, so a crew already signed up does not change under it.
    """
    if not row.positions and record.positions:
        row.positions = normalize_stored_positions(copy.deepcopy(record.positions))
    if row.min_staffing is None:
        row.min_staffing = record.min_staffing
