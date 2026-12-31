"""Marking a Life member Retired, and bringing them back."""

from datetime import date
from typing import Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.user import User
from app.services.member_retirement_service import (
    RETURNED_NOTE,
    MemberRetirementService,
)
from app.services.member_shift_release_service import (
    release_future_shift_commitments,
)
from app.services.staffing_clearance_notices import (
    send_not_cleared,
    send_retired,
    send_returned,
)
from app.services.staffing_clearance_service import (
    ClearanceReason,
    StaffingClearanceService,
)
from app.utils.org_timezone import resolve_org_today

router = APIRouter()


class RetireRequest(BaseModel):
    retired_on: Optional[date] = Field(
        default=None, description="The day they stepped away. Today when omitted."
    )


class RetirementResponse(BaseModel):
    user_id: str
    retired_on: Optional[date]
    #: The two boxes the mark keeps ticked, as they now stand.
    no_longer_rides: bool
    compliance_exempt: bool
    #: Whether the member's email went out, so the officer knows to tell them.
    email_sent: bool
    shifts_released: int = 0


def _refused(error: Exception) -> HTTPException:
    if isinstance(error, LookupError):
        return HTTPException(status_code=404, detail="Member not found")
    return HTTPException(
        status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(error)
    )


async def _reload(db: AsyncSession, organization_id: str, user_id: UUID) -> User:
    # Afresh: the audit write and each seat release commit in between.
    member = await db.scalar(
        select(User)
        .where(User.id == str(user_id), User.organization_id == organization_id)
        .execution_options(populate_existing=True)
    )
    if member is None:
        raise HTTPException(status_code=404, detail="Member not found")
    return member


@router.post("/{user_id}/retirement", response_model=RetirementResponse)
async def mark_member_retired(
    user_id: UUID,
    request: RetireRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
) -> RetirementResponse:
    """
    Mark a Life member Retired: they have stepped away from the department.

    They keep Life and can still sign in. They are taken off shifts that have
    not started, stop answering to training and compliance requirements, and
    are emailed. Their positions are not changed. Nobody can do this to
    themselves.

    **Permissions required:** members.manage
    """
    org_id = str(current_user.organization_id)
    officer_id, officer_name = str(current_user.id), current_user.display_name
    username = current_user.username
    try:
        member = await MemberRetirementService(db).retire(
            org_id, str(user_id), request.retired_on, officer_id
        )
    except (LookupError, ValueError) as e:
        await db.rollback()
        raise _refused(e)
    retired_on = member.retired_on
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="member_marked_retired",
        event_category="user_management",
        severity="warning",
        event_data={
            "target_user_id": str(user_id),
            "retired_on": str(retired_on),
        },
        user_id=officer_id,
        username=username,
    )

    async def still_retired(_outreach: bool) -> bool:
        # Each release commits, so another officer may bring them back between
        # two of them.
        found = await db.scalar(
            select(User.retired_on)
            .where(User.id == str(user_id), User.organization_id == org_id)
            .with_for_update()
        )
        return found is not None

    released = await release_future_shift_commitments(
        db,
        organization_id=org_id,
        user_id=str(user_id),
        reason="marked_retired",
        performed_by_id=officer_id,
        performed_by_username=username,
        still_forbidden=still_retired,
    )
    member = await _reload(db, org_id, user_id)
    email_sent = await send_retired(db, member, officer_name, released.released_days)
    return _answer(
        await _reload(db, org_id, user_id), email_sent, released.assignments_released
    )


@router.delete("/{user_id}/retirement", response_model=RetirementResponse)
async def bring_member_back(
    user_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
) -> RetirementResponse:
    """
    Bring a member back from Retired.

    They answer to training and compliance requirements again, and start not
    cleared to staff until they meet them and an officer clears them. They are
    emailed. Nobody can do this for themselves.

    **Permissions required:** members.manage
    """
    org_id = str(current_user.organization_id)
    officer_id, officer_name = str(current_user.id), current_user.display_name
    username = current_user.username
    try:
        member, hold = await MemberRetirementService(db).bring_back(
            org_id, str(user_id), current_user
        )
    except (LookupError, ValueError) as e:
        await db.rollback()
        raise _refused(e)
    held = hold is not None
    await db.commit()
    await log_audit_event(
        db=db,
        event_type="member_returned_from_retired",
        event_category="user_management",
        severity="warning",
        event_data={"target_user_id": str(user_id)},
        user_id=officer_id,
        username=username,
    )
    member = await _reload(db, org_id, user_id)
    if held:
        clearance = await StaffingClearanceService(db).on_day(
            org_id, member, await resolve_org_today(db, org_id)
        )
        email_sent = await send_not_cleared(
            db,
            member,
            officer_name,
            ClearanceReason.OUT_OF_COMPLIANCE,
            RETURNED_NOTE,
            [],
            clearance.outside_leave.stopped_activities,
            returned=True,
        )
    else:
        email_sent = await send_returned(db, member, officer_name)
    return _answer(await _reload(db, org_id, user_id), email_sent)


def _answer(member: User, email_sent: bool, released: int = 0) -> RetirementResponse:
    return RetirementResponse(
        user_id=str(member.id),
        retired_on=member.retired_on,
        no_longer_rides=member.no_longer_rides,
        compliance_exempt=member.compliance_exempt,
        email_sent=email_sent,
        shifts_released=released,
    )
