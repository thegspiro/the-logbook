"""First annuals that would fall more than 13 months after the entry screening.

Owner decision 2026-12-22. An applicant's entry screening counts as their
first, so a requirement due on a shared date, or by birth month, can put the
next one up to 18 months later. Until the Chief allows that, the first annual
is due at 13 months (``screening_deadline``).

Only the entry screening still deciding the member's standing is listed: once
they have had an annual, the gap is history.
"""

from datetime import datetime, timezone
from typing import Dict, List, NamedTuple

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.medical_screening import ScreeningRecord
from app.models.user import User
from app.schemas.medical_screening import ScreeningLongGap
from app.services.medical_screening_service import MedicalScreeningService
from app.utils.member_names import format_display_name


class _Gap(NamedTuple):
    record: ScreeningRecord
    view: ScreeningLongGap


async def _gaps(db: AsyncSession, organization_id: str) -> List[_Gap]:
    found = await MedicalScreeningService(db).entry_screening_gaps(organization_id)
    if not found:
        return []
    people = {str(gap.record.user_id) for gap in found} | {
        str(gap.record.long_gap_approved_by)
        for gap in found
        if gap.record.long_gap_approved_by
    }
    names: Dict[str, str] = {
        str(user_id): format_display_name(first, last, preferred)
        for user_id, first, last, preferred in (
            await db.execute(
                select(
                    User.id, User.first_name, User.last_name, User.preferred_name
                ).where(User.organization_id == organization_id, User.id.in_(people))
            )
        ).all()
    }
    gaps = [
        _Gap(
            gap.record,
            ScreeningLongGap(
                record_id=str(gap.record.id),
                member_name=names.get(str(gap.record.user_id), ""),
                requirement_name=gap.requirement.name,
                entry_date=gap.entry_date,
                standard_due_date=gap.standard_due,
                extended_due_date=gap.extended_due,
                approved=gap.record.long_gap_approved_at is not None,
                approved_by_name=names.get(str(gap.record.long_gap_approved_by)),
                approved_at=gap.record.long_gap_approved_at,
            ),
        )
        for gap in found
    ]
    gaps.sort(
        key=lambda g: (
            g.view.approved,
            g.view.standard_due_date,
            g.view.member_name,
            g.view.record_id,
        )
    )
    return gaps


async def list_long_gaps(
    db: AsyncSession, organization_id: str
) -> List[ScreeningLongGap]:
    """The list the Chief decides from, those still waiting first."""
    return [gap.view for gap in await _gaps(db, organization_id)]


async def set_long_gap(
    db: AsyncSession, organization_id: str, record_id: str, *, approved: bool, by: str
) -> None:
    """Allow one listed gap, or withdraw that; repeating it changes nothing.

    Resolved through the department's own list, which is the in-org check and
    keeps this from reaching any other screening record. Raises ``LookupError``
    for one not on it.
    """
    record = next(
        (
            gap.record
            for gap in await _gaps(db, organization_id)
            if str(gap.record.id) == record_id
        ),
        None,
    )
    if record is None:
        raise LookupError("Entry screening not found")
    if approved == (record.long_gap_approved_at is not None):
        return
    record.long_gap_approved_at = datetime.now(timezone.utc) if approved else None
    record.long_gap_approved_by = by if approved else None
    await db.flush()
