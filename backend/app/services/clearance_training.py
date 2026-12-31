"""Telling a member how training starts and ends their clearance to staff.

The holds themselves are ``StaffingClearanceService``'s. Everything here runs
after the change it follows was committed, and never raises: a new member stays
created and a completion stays completed whatever happens to a notice.
"""

from typing import Any, Optional

from loguru import logger
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.audit import log_audit_event
from app.models.training import (
    ProgramEnrollment,
    RequirementProgress,
    TrainingProgram,
)
from app.models.user import User
from app.services.staffing_clearance_notices import (
    send_starts_not_cleared,
    send_training_finished,
)
from app.services.staffing_clearance_service import (
    ClearanceReason,
    StaffingClearanceService,
)
from app.utils.org_timezone import resolve_org_today


async def tell_new_member(db: AsyncSession, organization_id: Any, user_id: Any) -> bool:
    """Email a new member that they start not cleared, and why."""
    try:
        org_id = str(organization_id)
        member = await db.get(User, str(user_id))
        if member is None or str(member.organization_id) != org_id:
            return False
        today = await resolve_org_today(db, org_id)
        clearance = await StaffingClearanceService(db).on_day(org_id, member, today)
        return await send_starts_not_cleared(db, member, clearance)
    except Exception:
        logger.exception("Could not tell new member {} about clearance", user_id)
        await db.rollback()
        return False


async def _signed_off_own_work(db: AsyncSession, enrollment_id: Any) -> bool:
    """Whether the member signed off a required item of their own program.

    A training officer can be enrolled themselves. Every officer sign-off
    stamps ``verified_by``, whichever screen or feed it came through, so this
    also catches an item signed off before the one that completed the program.
    """
    # Imported here: that service calls this module.
    from app.services.training_program_service import TrainingProgramService

    enrollment = await db.get(ProgramEnrollment, str(enrollment_id))
    if enrollment is None:
        return False
    required = await TrainingProgramService(db).get_required_requirement_ids(
        program_id=enrollment.program_id
    )
    own = await db.scalar(
        select(RequirementProgress.id)
        .where(
            RequirementProgress.enrollment_id == str(enrollment.id),
            RequirementProgress.requirement_id.in_(required),
            RequirementProgress.verified_by == str(enrollment.user_id),
        )
        .limit(1)
    )
    return own is not None


async def clear_on_completion(
    db: AsyncSession,
    organization_id: Any,
    user_id: Any,
    program_id: Any,
    enrollment_id: Any,
    completed_by: Optional[Any] = None,
) -> None:
    """End "still in training" for a member who completed a clearing program,
    record it and email them. Commits. Safe to run twice: the second run finds
    no hold in effect.

    ``completed_by`` is the officer who marked it complete by hand. Without
    one, a completion the member signed off any part of counts as their own."""
    org_id, member_id = str(organization_id), str(user_id)
    try:
        program_name = await db.scalar(
            select(TrainingProgram.name).where(
                TrainingProgram.id == str(program_id),
                TrainingProgram.organization_id == org_id,
            )
        )
        if program_name is None:
            return
        if completed_by is None and await _signed_off_own_work(db, enrollment_id):
            completed_by = member_id
        service = StaffingClearanceService(db)
        hold = await service.finish_training(
            org_id,
            member_id,
            str(program_id),
            program_name,
            str(completed_by) if completed_by else None,
        )
        if hold is None:
            await db.commit()
            return
        # Neither the reason nor the program, which would give it away:
        # audit.view is held by roles that may not see why.
        await log_audit_event(
            db=db,
            event_type="member_clearance_confirmed",
            event_category="user_management",
            severity="info",
            event_data={
                "target_user_id": member_id,
                "hold_id": str(hold.id),
            },
            organization_id=org_id,
        )
        await db.commit()
        member = await db.get(User, member_id)
        if member is None:
            return
        today = await resolve_org_today(db, org_id)
        clearance = await service.on_day(org_id, member, today)
        leave = (
            await service.leave_on(org_id, member_id, today)
            if ClearanceReason.ON_LEAVE in clearance.reasons
            else None
        )
        await send_training_finished(
            db, member, program_name, clearance, leave[1] if leave else None
        )
    except Exception:
        logger.exception("Could not clear member {} after their program", member_id)
        await db.rollback()
