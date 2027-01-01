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

from sqlalchemy import and_, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.apparatus import Apparatus
from app.models.training import (
    BasicApparatus,
    Shift,
    ShiftEquipmentCheck,
    ShiftPreWorkSession,
    ShiftTemplate,
    StandingShiftClaim,
    TrainingModuleConfig,
)
from app.services.truck_stock_service import TruckStockService
from app.utils.org_timezone import resolve_org_today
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

    A shift that has ended keeps the record it ran on; one under way goes
    with the truck, whose stock its crew is working from. Patterns need nothing:
    they take the vehicle from their template. What crews counted on the truck
    for a shared equipment checklist goes with it. Flushes without committing, so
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
    now = datetime.now(timezone.utc)
    today = await resolve_org_today(db, organization_id)
    # Locking reads: a scheduler moving one of these to another vehicle while
    # this runs holds its row, and the older copy must not be written back.
    templates = list(
        (
            await db.execute(
                select(ShiftTemplate)
                .where(
                    ShiftTemplate.organization_id == organization_id,
                    ShiftTemplate.apparatus_id.in_(setup),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )
    shifts = list(
        (
            await db.execute(
                select(Shift)
                .where(
                    Shift.organization_id == organization_id,
                    Shift.apparatus_id.in_(setup),
                    # ``equipment_occasion_service.is_under_way``, and later.
                    or_(
                        Shift.start_time > now,
                        Shift.end_time > now,
                        and_(Shift.end_time.is_(None), Shift.shift_date == today),
                    ),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )
    for template in templates:
        _keep_crew(template, setup[str(template.apparatus_id)])
        template.apparatus_id = apparatus_id
    for shift in shifts:
        _keep_crew(shift, setup[str(shift.apparatus_id)])
        # Same truck, so the checklists recorded for it still stand.
        if shift.checks_recorded_for in setup:
            shift.checks_recorded_for = apparatus_id
        shift.apparatus_id = apparatus_id

    if shifts:
        moved = [str(s.id) for s in shifts]
        # A check on a setup record stores no apparatus, and a part-filed one
        # is only found again under the vehicle its shift now runs.
        await db.execute(
            update(ShiftEquipmentCheck)
            .where(
                ShiftEquipmentCheck.organization_id == organization_id,
                ShiftEquipmentCheck.shift_id.in_(moved),
                or_(
                    ShiftEquipmentCheck.apparatus_id.is_(None),
                    ShiftEquipmentCheck.apparatus_id.in_(setup),
                ),
            )
            .values(apparatus_id=apparatus_id)
            .execution_options(synchronize_session=False)
        )
        await db.execute(
            update(ShiftPreWorkSession)
            .where(
                ShiftPreWorkSession.organization_id == organization_id,
                ShiftPreWorkSession.shift_id.in_(moved),
                ShiftPreWorkSession.apparatus_id.in_(setup),
            )
            .values(apparatus_id=apparatus_id)
            .execution_options(synchronize_session=False)
        )
    claims = list(
        (
            await db.execute(
                select(StandingShiftClaim)
                .where(
                    StandingShiftClaim.organization_id == organization_id,
                    StandingShiftClaim.apparatus_id.in_(setup),
                    StandingShiftClaim.is_active.is_(True),
                )
                .with_for_update()
                .execution_options(populate_existing=True)
            )
        ).scalars()
    )
    positions = await TruckStockService(db).move_to_apparatus(
        organization_id, setup, apparatus_id
    )
    active = [record for record in setup.values() if record.is_active]
    if not (active or templates or shifts or claims or positions):
        return None

    for claim in claims:
        claim.apparatus_id = apparatus_id

    await _offer_in_past_shift_entry(db, organization_id, setup, apparatus_id)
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
            "stock_positions": positions,
        },
        user_id=str(switched_by),
        organization_id=organization_id,
    )
    return switch


async def replaced_setup_ids(
    db: AsyncSession, apparatus_id: str, organization_id: str
) -> list[str]:
    """The retired setup records this apparatus took over from, which its
    earlier shifts still name.
    """
    unit = await db.scalar(
        select(Apparatus.unit_number).where(
            Apparatus.id == apparatus_id,
            Apparatus.organization_id == organization_id,
        )
    )
    if not _unit_key(unit):
        return []
    retired = await db.execute(
        select(BasicApparatus.id, BasicApparatus.unit_number).where(
            BasicApparatus.organization_id == organization_id,
            BasicApparatus.is_active.is_(False),
        )
    )
    return [str(i) for i, number in retired if _unit_key(number) == _unit_key(unit)]


async def _offer_in_past_shift_entry(
    db: AsyncSession,
    organization_id: str,
    setup: dict[str, BasicApparatus],
    apparatus_id: str,
) -> None:
    """Swap the vehicle in the list of apparatus past shifts can be entered
    for. A retired record in that list matches nothing the form offers.
    """
    config = await db.scalar(
        select(TrainingModuleConfig)
        .where(TrainingModuleConfig.organization_id == organization_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    listed = config.manual_entry_apparatus_ids if config else None
    if config is None or not listed or not setup.keys() & set(listed):
        return
    config.manual_entry_apparatus_ids = list(
        dict.fromkeys(apparatus_id if i in setup else i for i in listed)
    )


def _keep_crew(row: ShiftTemplate | Shift, record: BasicApparatus) -> None:
    """Write down the seats and minimum a shift or template was reading from
    the setup record, so a crew already signed up does not change under it.
    """
    if not row.positions and record.positions:
        row.positions = normalize_stored_positions(copy.deepcopy(record.positions))
    if row.min_staffing is None:
        row.min_staffing = record.min_staffing
