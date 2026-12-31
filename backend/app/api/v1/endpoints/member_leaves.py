"""
Member Leave of Absence API Endpoints

Manages leave of absence periods for department members.
When a member has an active leave for a month, that month is excluded
from rolling-period requirement calculations in the training module
and from shift scheduling in the shift module.

These endpoints live under the membership module:
POST   /users/leaves-of-absence                  - Create a leave
GET    /users/leaves-of-absence                  - List leaves (officers)
GET    /users/{user_id}/leaves-of-absence        - Get a member's leaves
GET    /users/leaves-of-absence/me               - Get current user's leaves
PATCH  /users/leaves-of-absence/{id}             - Update a leave
DELETE /users/leaves-of-absence/{id}             - Deactivate a leave
"""

from datetime import date, datetime, timedelta

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from loguru import logger
from pydantic import BaseModel
from sqlalchemy import and_, case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    AtStation,
    PaginationParams,
    _collect_user_permissions,
    _has_permission,
    get_current_user,
    require_all_permissions,
    require_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found, safe_error_detail
from app.models.user import LeaveType, MemberLeaveOfAbsence, User
from app.services.leave_of_absence_notices import (
    notice_kind,
    send_leave_notice,
    snapshot,
)
from app.services.member_leave_service import (
    LeaveDays,
    MemberLeaveService,
    covering_day,
    newly_covered_days,
)
from app.services.scheduling_service import SchedulingService
from app.utils.org_timezone import resolve_org_today
from app.utils.separation_of_duties import is_own_grant

router = APIRouter()


class LeaveWidgetResponse(BaseModel):
    active: int
    ending_within_30_days: int
    open_ended: int
    queue_url: str = "/members?leave=active"


async def _audit_leave_read(
    db: AsyncSession,
    current_user: User,
    event_type: str,
    event_data: dict,
    record_count: int,
) -> None:
    """Record that an officer read leave records that may state a medical reason.

    A leave's free-text reason can describe a member's health, so reading
    someone else's is access the audit trail has to answer for (HIPAA
    §164.312(b)). One event per request, never the reason text itself.
    """
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="user_management",
        severity="info",
        event_data={**event_data, "record_count": record_count},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get("/leaves-of-absence/widget-summary", response_model=LeaveWidgetResponse)
async def leave_widget_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """Return oversight counts only, scoped to the officer's organization.

    **Requires permission: members.manage**
    """
    # Leaves whose dates cover today (owner decision 2026-12-15, ORU2-6): one
    # that has ended keeps its active flag, and one yet to begin has it already.
    today = await resolve_org_today(db, current_user.organization_id)
    # Counted in SQL (USR-5): leave rows are never deleted and the `active`
    # flag only clears when somebody deactivates one, so loading them to count
    # in Python cost a department more on every dashboard load for as long as
    # it existed. Same three tallies, same definitions, one aggregate row.
    end = MemberLeaveOfAbsence.end_date
    counts = (
        await db.execute(
            select(
                func.count(MemberLeaveOfAbsence.id),
                func.coalesce(
                    func.sum(
                        case(
                            (
                                and_(
                                    end.is_not(None),
                                    end <= today + timedelta(days=30),
                                ),
                                1,
                            ),
                            else_=0,
                        )
                    ),
                    0,
                ),
                func.coalesce(func.sum(case((end.is_(None), 1), else_=0)), 0),
            ).where(
                MemberLeaveOfAbsence.organization_id == current_user.organization_id,
                covering_day(today),
            )
        )
    ).one()
    return LeaveWidgetResponse(
        active=int(counts[0] or 0),
        ending_within_30_days=int(counts[1] or 0),
        open_ended=int(counts[2] or 0),
    )


# ==================== Schemas ====================


class LeaveOfAbsenceCreate(BaseModel):
    user_id: str
    leave_type: str = "leave_of_absence"
    reason: str | None = None
    start_date: date
    end_date: date | None = None  # None = permanent leave
    exempt_from_training_waiver: bool = (
        False  # Override: keep training requirements active
    )


class LeaveOfAbsenceUpdate(BaseModel):
    leave_type: str | None = None
    reason: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    active: bool | None = None
    exempt_from_training_waiver: bool | None = None


class LeaveOfAbsenceResponse(BaseModel):
    id: str
    organization_id: str
    user_id: str
    leave_type: str
    reason: str | None = None
    start_date: date
    end_date: date | None = None
    granted_by: str | None = None
    granted_at: datetime | None = None
    active: bool
    exempt_from_training_waiver: bool = False
    linked_training_waiver_id: str | None = None
    # Set by the create endpoint when the dates touched a leave the member was
    # already on, and that leave was extended (or already covered them).
    extended_existing: bool = False
    created_at: datetime | None = None
    updated_at: datetime | None = None

    model_config = {"from_attributes": True}


# ==================== Helpers ====================


def _dates(days: LeaveDays) -> dict:
    return {"start_date": days[0], "end_date": days[1]}


async def _release_seats(
    db: AsyncSession,
    current_user: User,
    leave: MemberLeaveOfAbsence,
    had: LeaveDays | None,
) -> None:
    """Free the member's seats on the days this change added to their leave.

    ``had`` is the dates the leave covered before, None when it covered none.
    Best-effort: the leave itself is already committed.
    """
    try:
        await SchedulingService(db).release_seats_for_leave(
            current_user.organization_id,
            str(leave.user_id),
            newly_covered_days(had, (leave.start_date, leave.end_date)),
        )
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning(
            "Failed to cancel shift assignments for leave {}: {}", leave.id, exc
        )


def _to_response(leave, extended_existing: bool = False) -> LeaveOfAbsenceResponse:
    return LeaveOfAbsenceResponse(
        extended_existing=extended_existing,
        id=str(leave.id),
        organization_id=str(leave.organization_id),
        user_id=str(leave.user_id),
        leave_type=(
            leave.leave_type.value
            if hasattr(leave.leave_type, "value")
            else str(leave.leave_type)
        ),
        reason=leave.reason,
        start_date=leave.start_date,
        end_date=leave.end_date,
        granted_by=str(leave.granted_by) if leave.granted_by else None,
        granted_at=leave.granted_at,
        active=leave.active,
        exempt_from_training_waiver=leave.exempt_from_training_waiver,
        linked_training_waiver_id=leave.linked_training_waiver_id,
        created_at=leave.created_at,
        updated_at=leave.updated_at,
    )


# ==================== Endpoints ====================


@router.post(
    "/leaves-of-absence",
    response_model=LeaveOfAbsenceResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_leave_of_absence(
    data: LeaveOfAbsenceCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_all_permissions("members.manage", "scheduling.assign")
    ),
):
    """Create a leave of absence for a member.

    Dates touching a leave the member already has extend that leave instead,
    keeping its type, reason and training setting (``extended_existing``).

    Not for oneself (owner decision 2026-11-16, ADV2-9): the caller's own
    leave goes through a leave request, which they cannot approve. 400.
    """
    if data.end_date and data.end_date < data.start_date:
        raise HTTPException(
            status_code=400, detail="The end date cannot be before the start date"
        )

    svc = MemberLeaveService(db)
    try:
        leave, had = await svc.record_leave(
            organization_id=str(current_user.organization_id),
            user_id=data.user_id,
            start_date=data.start_date,
            end_date=data.end_date,
            leave_type=data.leave_type,
            reason=data.reason,
            granted_by=str(current_user.id),
            exempt_from_training_waiver=data.exempt_from_training_waiver,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))

    now = (leave.start_date, leave.end_date)
    before = None if had is None else {**snapshot(leave), **_dates(had)}
    if had == now:
        # Already covered, a repeat of the same request included: nothing
        # changed, so there is nothing to record, release or announce.
        return _to_response(leave, extended_existing=True)

    await log_audit_event(
        db=db,
        event_type=(
            "leave_of_absence_created" if had is None else "leave_of_absence_updated"
        ),
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(leave.user_id),
            "leave_id": str(leave.id),
            "leave_type": LeaveType(leave.leave_type).value,
            "start_date": leave.start_date.isoformat(),
            "end_date": leave.end_date.isoformat() if leave.end_date else None,
            **({} if had is None else {"extended_existing": True}),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # Keep the schedule representative: drop the member's existing shift
    # assignments during the leave so those slots show as open for fill-in or
    # hold-over. Best-effort — the leave itself is already committed.
    await _release_seats(db, current_user, leave, had)

    _notify_member(background_tasks, current_user, leave, before)
    return _to_response(leave, extended_existing=had is not None)


@router.get("/leaves-of-absence", response_model=list[LeaveOfAbsenceResponse])
async def list_leaves_of_absence(
    user_id: str | None = Query(None),
    active_only: bool = Query(True),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """List leaves of absence for the organization."""
    svc = MemberLeaveService(db)
    leaves = await svc.list_leaves(
        organization_id=str(current_user.organization_id),
        user_id=user_id,
        active_only=active_only,
    )
    paginated = leaves[pagination.skip : pagination.skip + pagination.limit]
    await _audit_leave_read(
        db,
        current_user,
        "member_leaves_listed",
        {"user_id": user_id, "active_only": active_only},
        len(paginated),
    )
    return [_to_response(leave) for leave in paginated]


@router.get("/leaves-of-absence/me", response_model=list[LeaveOfAbsenceResponse])
async def get_my_leaves(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
    at_station: AtStation = False,
):
    """Get current user's leaves of absence.

    SEC: a shared station's shift board reads these for their dates. The reason
    and the kind of leave can be medical, and the next person at the screen
    could read them, so both are left out there.
    """
    svc = MemberLeaveService(db)
    leaves = await svc.list_leaves(
        organization_id=str(current_user.organization_id),
        user_id=str(current_user.id),
        active_only=True,
    )
    responses = [_to_response(leave) for leave in leaves]
    if at_station:
        for response in responses:
            response.reason = None
            response.leave_type = LeaveType.LEAVE_OF_ABSENCE.value
    return responses


@router.get("/{user_id}/leaves-of-absence", response_model=list[LeaveOfAbsenceResponse])
async def get_member_leaves(
    user_id: str,
    active_only: bool = Query(True),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get a specific member's leaves of absence."""
    # Members can view their own; officers can view anyone's
    is_own = str(current_user.id) == user_id
    if not is_own:
        user_perms = _collect_user_permissions(current_user)
        if not _has_permission("members.manage", user_perms):
            raise HTTPException(status_code=403, detail="Not authorized")

    svc = MemberLeaveService(db)
    leaves = await svc.list_leaves(
        organization_id=str(current_user.organization_id),
        user_id=user_id,
        active_only=active_only,
    )
    paginated = leaves[pagination.skip : pagination.skip + pagination.limit]
    if not is_own:
        await _audit_leave_read(
            db,
            current_user,
            "member_leaves_viewed",
            {"target_user_id": user_id, "active_only": active_only},
            len(paginated),
        )
    return [_to_response(leave) for leave in paginated]


@router.patch("/leaves-of-absence/{leave_id}", response_model=LeaveOfAbsenceResponse)
async def update_leave_of_absence(
    leave_id: str,
    data: LeaveOfAbsenceUpdate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """Update a leave of absence.

    Not one's own (owner decision 2026-11-16, ADV2-9): extending a leave, or
    turning its training waiver back on, excuses requirements as granting one
    does, and this route needs only ``members.manage``. Ending one's own leave
    early stays open through the delete route, since it excuses nothing.
    """
    svc = MemberLeaveService(db)
    updates = data.model_dump(exclude_unset=True)
    existing = await svc.get_leave(
        organization_id=str(current_user.organization_id), leave_id=leave_id
    )
    if existing is not None and is_own_grant(current_user.id, existing.user_id):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=(
                "You cannot change your own leave of absence. Submit a leave "
                "request, or ask another officer."
            ),
        )
    before = snapshot(existing) if existing else None
    try:
        updated = await svc.update_leave(
            organization_id=str(current_user.organization_id),
            leave_id=leave_id,
            **updates,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))
    leave = ensure_found(updated, "Leave of absence")

    await log_audit_event(
        db=db,
        event_type="leave_of_absence_updated",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(leave.user_id),
            "leave_id": str(leave.id),
            "fields_changed": sorted(updates.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    # Extending or re-activating a leave covers days the member may still be
    # rostered on. Creating a leave and approving an extension both release
    # those shifts; this edit did not, and left the member scheduled on the
    # new days (app-review ORU6-6). Only the new days: a shift the member
    # signed up for during the leave stays theirs.
    if leave.active and before is not None:
        await _release_seats(
            db,
            current_user,
            leave,
            (before["start_date"], before["end_date"]) if before["active"] else None,
        )

    if before is not None:
        _notify_member(background_tasks, current_user, leave, before)
    return _to_response(leave)


@router.delete("/leaves-of-absence/{leave_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_leave_of_absence(
    leave_id: str,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("members.manage")),
):
    """Deactivate a leave of absence (soft delete)."""
    svc = MemberLeaveService(db)
    # Fetched before deactivation so the audit event still has the leave's
    # target member — deactivate_leave returns only a success flag.
    leave = await svc.get_leave(
        organization_id=str(current_user.organization_id), leave_id=leave_id
    )
    before = snapshot(leave) if leave else None
    success = await svc.deactivate_leave(
        organization_id=str(current_user.organization_id),
        leave_id=leave_id,
    )
    ensure_found(success, "Leave of absence")

    await log_audit_event(
        db=db,
        event_type="leave_of_absence_deleted",
        event_category="user_management",
        severity="info",
        event_data={
            "target_user_id": str(leave.user_id) if leave else None,
            "leave_id": leave_id,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    if leave is not None and before is not None:
        _notify_member(background_tasks, current_user, leave, before)


def _notify_member(
    background_tasks: BackgroundTasks,
    current_user: User,
    leave: MemberLeaveOfAbsence,
    before: dict | None,
) -> None:
    """Email the leave's member about the change, after the response is sent.

    Decided from the leave before and after this request, so one that changes
    nothing the member is told about -- a repeated PATCH, a second DELETE --
    sends nothing (pitfall #36).
    """
    kind = notice_kind(before, snapshot(leave))
    if kind is None:
        return
    background_tasks.add_task(
        send_leave_notice,
        str(current_user.organization_id),
        str(leave.id),
        str(current_user.id),
        kind,
    )
