"""
Equipment Occasion Service

Records which checklists each shift owed (EC2-22; see
``models/equipment_check_occasion.py``). It runs in two places:

* on a schedule, for every shift that has started, so the record is made while
  the checklists that applied are still the published ones; and
* just before and just after a checklist is published, changed or deleted, or a
  shift template's checklist links change, so an edit between two scheduled
  runs is not missed, nor one made in a shift's last minutes.

A shift is settled again on each run while it is under way, because a
checklist published during a shift is owed by it. Once it is over, its record
is final.
"""

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from typing import Dict, List, Optional, Sequence, Set

from sqlalchemy import or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.models.apparatus import EquipmentCheckTemplate
from app.models.equipment_check_occasion import EquipmentCheckOccasion, OccasionSource
from app.models.training import Shift, ShiftEquipmentCheck, ShiftStatus
from app.utils.org_timezone import resolve_org_today

# A first run records this far back, matching how far the readiness board can
# be asked to look (``_build_occasions``' lookback cap).
BACKFILL_DAYS = 400
# Before an edit, only recent shifts can still be unrecorded.
EDIT_LOOKBACK_DAYS = 2
# Shifts per run, newest first; a long backlog is worked off over several.
BATCH_SIZE = 500

_PRECEDENCE = {
    OccasionSource.SHIFT_TEMPLATE.value: 0,
    OccasionSource.APPARATUS.value: 1,
    OccasionSource.APPARATUS_TYPE.value: 2,
}


@dataclass(frozen=True)
class OwedChecklist:
    """A checklist a shift owes, whichever record it was read from."""

    id: str
    name: str
    check_timing: str
    revision: Optional[int]
    source: str
    # Set only for a deleted checklist; see EquipmentCheckOccasion.check_id.
    check_id: Optional[str] = None


def as_utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value


def is_under_way(shift: Shift, now: datetime, today: date) -> bool:
    """Whether the shift has started and is not over.

    A shift with no recorded end runs until the department's day does.
    """
    start = getattr(shift, "start_time", None)
    if start is not None and as_utc(start) > now:
        return False
    end = getattr(shift, "end_time", None)
    if end is not None:
        return as_utc(end) > now
    return bool(shift.shift_date == today)


def is_recorded(shift: Shift) -> bool:
    """Whether the shift's checklists are recorded for the apparatus it is on.

    Keyed on the apparatus, not a plain flag: a shift moved to another truck
    owes that truck's checklists, so the record made for the first no longer
    describes it.
    """
    recorded_for = getattr(shift, "checks_recorded_for", None)
    return bool(recorded_for) and str(recorded_for) == str(shift.apparatus_id)


def settle(
    recorded: Sequence[OwedChecklist],
    live: Sequence[OwedChecklist],
    filed: Set[str],
) -> List[OwedChecklist]:
    """What a shift under way owes, from what was recorded and what applies now.

    Nothing recorded is dropped because its checklist was unpublished since:
    the crew was offered it. The precedence between sources is the one checks
    are offered by (``EquipmentCheckService._resolve_templates``), so the
    type-wide checklist does not stand in for a truck's own while that one is
    being edited, and gives way to it once it is published. A filed check is
    kept whatever its source.
    """
    ranks = [
        _PRECEDENCE[o.source] for o in [*recorded, *live] if o.source in _PRECEDENCE
    ]
    best = min(ranks, default=0)
    owed: Dict[str, OwedChecklist] = {}
    for entry in [*recorded, *live]:
        rank = _PRECEDENCE.get(entry.source, best)
        if rank > best and entry.id not in filed:
            continue
        # A live entry replaces its recorded one: until the shift is over, the
        # revision it owes is the latest published.
        owed[entry.id] = entry
    return list(owed.values())


class EquipmentOccasionService:
    """Keeps each shift's record of the checklists it owed."""

    def __init__(self, db: AsyncSession):
        self.db = db

    async def load_recorded(
        self, organization_id: str, shift_ids: Sequence[str]
    ) -> Dict[str, List[OwedChecklist]]:
        """Recorded checklists by shift id."""
        if not shift_ids:
            return {}
        rows = await self.db.scalars(
            select(EquipmentCheckOccasion)
            .where(
                EquipmentCheckOccasion.organization_id == organization_id,
                EquipmentCheckOccasion.shift_id.in_(shift_ids),
            )
            .order_by(
                EquipmentCheckOccasion.template_name, EquipmentCheckOccasion.template_id
            )
        )
        recorded: Dict[str, List[OwedChecklist]] = {}
        for row in rows.all():
            recorded.setdefault(str(row.shift_id), []).append(
                OwedChecklist(
                    id=str(row.template_id),
                    name=row.template_name,
                    check_timing=row.check_timing,
                    revision=row.template_revision,
                    source=row.source,
                    check_id=str(row.check_id) if row.check_id else None,
                )
            )
        return recorded

    async def record(
        self,
        organization_id: str,
        *,
        lookback_days: int = BACKFILL_DAYS,
        now: Optional[datetime] = None,
    ) -> int:
        """Record every started shift that needs it. Returns how many changed.

        Flushes; the caller commits. A shift another session is recording, or
        saving, is skipped and picked up by the next run.
        """
        # Imported here: the readiness service reads what this one writes.
        from app.services.equipment_readiness_service import EquipmentReadinessService

        now = now or datetime.now(timezone.utc)
        today = await resolve_org_today(self.db, organization_id)
        readiness = EquipmentReadinessService(self.db)
        fleet = await readiness._load_fleet(organization_id)
        if not fleet:
            return 0
        shifts = list(
            await self.db.scalars(
                select(Shift)
                .where(
                    Shift.organization_id == organization_id,
                    Shift.shift_date >= today - timedelta(days=lookback_days),
                    Shift.start_time <= now,
                    Shift.status != ShiftStatus.CANCELLED,
                    Shift.apparatus_id.in_(list(fleet)),
                    or_(
                        Shift.checks_recorded_for.is_(None),
                        Shift.checks_recorded_for != Shift.apparatus_id,
                        Shift.end_time > now,
                        Shift.end_time.is_(None) & (Shift.shift_date == today),
                    ),
                )
                .order_by(Shift.start_time.desc())
                .limit(BATCH_SIZE)
                .with_for_update(skip_locked=True)
                .execution_options(populate_existing=True)
            )
        )
        if not shifts:
            return 0

        shift_ids = [str(s.id) for s in shifts]
        live = await readiness.applicable_checklists(organization_id, fleet, shifts)
        recorded = await self.load_recorded(organization_id, shift_ids)
        filed = await self.load_filed(organization_id, shift_ids)

        changed = 0
        for shift in shifts:
            shift_id = str(shift.id)
            before = recorded.get(shift_id, [])
            shift_filed = filed.get(shift_id, {})
            # A record made for another truck says nothing about this one,
            # except where a check was filed on it.
            kept = (
                before
                if is_recorded(shift)
                else [o for o in before if o.id in shift_filed]
            )
            owed = settle(kept, live.get(shift_id, []), set(shift_filed))
            known = {o.id for o in owed}
            owed += [o for tid, o in shift_filed.items() if tid not in known]
            if is_recorded(shift) and set(owed) == set(before):
                continue
            await self._write(shift, before, owed)
            changed += 1
        await self.db.flush()
        return changed

    async def load_filed(
        self, organization_id: str, shift_ids: List[str]
    ) -> Dict[str, Dict[str, OwedChecklist]]:
        """Checklists a check was filed on, by shift and then by checklist."""
        rows = await self.db.execute(
            select(
                ShiftEquipmentCheck.shift_id,
                ShiftEquipmentCheck.check_timing,
                ShiftEquipmentCheck.template_revision,
                EquipmentCheckTemplate.id,
                EquipmentCheckTemplate.name,
            )
            .join(
                EquipmentCheckTemplate,
                EquipmentCheckTemplate.id == ShiftEquipmentCheck.template_id,
            )
            .where(
                ShiftEquipmentCheck.organization_id == organization_id,
                ShiftEquipmentCheck.shift_id.in_(shift_ids),
            )
        )
        filed: Dict[str, Dict[str, OwedChecklist]] = {}
        for shift_id, timing, revision, template_id, name in rows.all():
            filed.setdefault(str(shift_id), {})[str(template_id)] = OwedChecklist(
                id=str(template_id),
                name=name,
                check_timing=timing,
                revision=revision,
                source=OccasionSource.FILED.value,
            )
        return filed

    async def _write(
        self, shift: Shift, before: List[OwedChecklist], owed: List[OwedChecklist]
    ) -> None:
        """Make the shift's rows match *owed* and mark it recorded."""
        wanted = {o.id: o for o in owed}
        rows = await self.db.scalars(
            select(EquipmentCheckOccasion).where(
                EquipmentCheckOccasion.shift_id == shift.id,
                EquipmentCheckOccasion.organization_id == shift.organization_id,
            )
        )
        for row in rows.all():
            entry = wanted.pop(str(row.template_id), None)
            if entry is None:
                await self.db.delete(row)
                continue
            row.template_name = entry.name
            row.check_timing = entry.check_timing
            row.template_revision = entry.revision
            row.source = entry.source
        for entry in wanted.values():
            self.db.add(
                EquipmentCheckOccasion(
                    organization_id=shift.organization_id,
                    shift_id=shift.id,
                    template_id=entry.id,
                    template_name=entry.name,
                    check_timing=entry.check_timing,
                    template_revision=entry.revision,
                    source=entry.source,
                )
            )
        # Core, with updated_at held: recording is not an edit to the shift,
        # and an open edit form must not be refused as stale because of it.
        await self.db.execute(
            update(Shift)
            .where(Shift.id == shift.id, Shift.organization_id == shift.organization_id)
            .values(checks_recorded_for=shift.apparatus_id, updated_at=Shift.updated_at)
            .execution_options(synchronize_session=False)
        )
        set_committed_value(shift, "checks_recorded_for", shift.apparatus_id)

    async def detach_template(self, template_id: str, organization_id: str) -> None:
        """Before a checklist is deleted, tie its occasions to their checks.

        Deleting it clears ``template_id`` on every check filed against it, the
        only thing that pairs a check with the occasion it answered.
        """
        rows = await self.db.execute(
            select(EquipmentCheckOccasion, ShiftEquipmentCheck.id)
            .join(
                ShiftEquipmentCheck,
                (ShiftEquipmentCheck.shift_id == EquipmentCheckOccasion.shift_id)
                & (
                    ShiftEquipmentCheck.template_id
                    == EquipmentCheckOccasion.template_id
                ),
            )
            .where(
                EquipmentCheckOccasion.organization_id == organization_id,
                EquipmentCheckOccasion.template_id == template_id,
            )
        )
        for occasion, check_id in rows.all():
            occasion.check_id = check_id
