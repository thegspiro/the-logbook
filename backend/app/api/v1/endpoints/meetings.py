"""
Meeting Minutes API Endpoints

Endpoints for meeting minutes including meetings, attendees,
action items, and approval workflows.
"""

from datetime import date
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission, user_has_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.event_audience import audit_title
from app.core.utils import safe_error_detail, sanitize_error_message
from app.models.meeting import MeetingStatus, MeetingType
from app.models.user import User
from app.schemas.meetings import (
    ActionItemCreate,
    ActionItemResponse,
    ActionItemUpdate,
    MeetingAttendanceWaiverGrant,
    MeetingAttendeeCreate,
    MeetingAttendeeResponse,
    MeetingCreate,
    MeetingDetailResponse,
    MeetingReopen,
    MeetingResponse,
    MeetingsListResponse,
    MeetingsSummary,
    MeetingUpdate,
)
from app.services.agenda_document_access import (
    has_linked_documents,
    narrow_documents,
)
from app.services.attendance_waiver_service import MEETING_SPEC
from app.services.meetings_service import MeetingDeleteRefusedError, MeetingsService
from app.utils.held_positions import holds_any_position
from app.utils.separation_of_duties import is_own_grant

router = APIRouter()

_OWN_MEETING_WAIVER = (
    "You cannot excuse yourself from a meeting. Ask to be excused on the "
    "meeting's page, or have another officer record it."
)


# ============================================
# Meeting Endpoints
# ============================================


def _member_view_only(user: User) -> bool:
    """True for a caller who may read only approved, non-executive meetings.

    meetings.view and minutes.view are baseline member grants, so without this
    every member read draft and executive-session notes, motions, attendance
    and action items here while the Minutes API withheld the same content.
    """
    return not (
        user_has_permission(user, "meetings.manage")
        or user_has_permission(user, "minutes.manage")
    )


@router.get("", response_model=MeetingsListResponse)
async def list_meetings(
    meeting_type: MeetingType | None = None,
    status: MeetingStatus | None = None,
    search: str | None = None,
    from_date: date | None = None,
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.view", "minutes.view")),
):
    """List all meetings for the organization"""
    service = MeetingsService(db)
    meetings, total = await service.get_meetings(
        current_user.organization_id,
        meeting_type=meeting_type.value if meeting_type else None,
        status=status.value if status else None,
        search=search,
        from_date=from_date,
        skip=skip,
        limit=limit,
        member_visible_only=_member_view_only(current_user),
    )
    # Fill in creator_name the response declares (else "Created by …" never shows).
    await service.attach_creator_names(current_user.organization_id, list(meetings))
    # Same for the attendee / action-item counts each card renders.
    await service.attach_child_counts(list(meetings))

    shaped: list = []
    for m in meetings:
        if has_linked_documents(m.agenda_items):
            narrowed = MeetingResponse.model_validate(m)
            await narrow_documents(
                db, current_user.organization_id, current_user, narrowed.agenda_items
            )
            shaped.append(narrowed)
        else:
            shaped.append(m)
    return {
        "meetings": shaped,
        "total": total,
        "skip": skip,
        "limit": limit,
    }


@router.post(
    "", response_model=MeetingDetailResponse, status_code=status.HTTP_201_CREATED
)
async def create_meeting(
    meeting: MeetingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Create a new meeting with optional attendees and action items"""
    service = MeetingsService(db)
    meeting_data = meeting.model_dump(exclude_none=True)
    if "agenda_items" in meeting_data:
        try:
            meeting_data["agenda_items"] = await service.settle_agenda_items(
                meeting_data["agenda_items"], current_user.organization_id, current_user
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
    result, error = await service.create_meeting(
        current_user.organization_id, meeting_data, current_user.id
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_created",
        event_category="meetings",
        severity="info",
        event_data={"meeting_id": result.id, "title": await audit_title(db, result)},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    if has_linked_documents(result.agenda_items):
        created = MeetingDetailResponse.model_validate(result)
        await narrow_documents(
            db, current_user.organization_id, current_user, created.agenda_items
        )
        return created
    return result


@router.get("/{meeting_id}", response_model=MeetingDetailResponse)
async def get_meeting(
    meeting_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.view", "minutes.view")),
):
    """Get a meeting by ID with attendees and action items"""
    service = MeetingsService(db)
    # A meeting the caller may not read answers 404, not 403, so its id does
    # not confirm that an executive session or draft exists.
    meeting = await service.get_meeting_by_id(
        meeting_id,
        current_user.organization_id,
        member_visible_only=_member_view_only(current_user),
    )
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    await service.attach_creator_names(current_user.organization_id, [meeting])
    if has_linked_documents(meeting.agenda_items):
        detail = MeetingDetailResponse.model_validate(meeting)
        await narrow_documents(
            db, current_user.organization_id, current_user, detail.agenda_items
        )
        return detail
    return meeting


@router.patch("/{meeting_id}", response_model=MeetingResponse)
async def update_meeting(
    meeting_id: UUID,
    meeting: MeetingUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Update a meeting"""
    service = MeetingsService(db)
    # exclude_unset (not exclude_none): an explicit null must reach the
    # service as "clear this field" rather than being stripped as "omitted"
    # — apply_updates is what tells the two apart.
    update_data = meeting.model_dump(exclude_unset=True)
    if "agenda_items" in update_data:
        stored = await service.get_meeting_by_id(
            meeting_id, current_user.organization_id
        )
        try:
            update_data["agenda_items"] = await service.settle_agenda_items(
                update_data["agenda_items"],
                current_user.organization_id,
                current_user,
                existing=(stored.agenda_items if stored else None),
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=safe_error_detail(e))
    result, error = await service.update_meeting(
        meeting_id, current_user.organization_id, update_data
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_updated",
        event_category="meetings",
        severity="info",
        event_data={
            "meeting_id": str(meeting_id),
            "changed_fields": sorted(update_data.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    if has_linked_documents(result.agenda_items):
        updated = MeetingResponse.model_validate(result)
        await narrow_documents(
            db, current_user.organization_id, current_user, updated.agenda_items
        )
        return updated
    return result


@router.delete("/{meeting_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_meeting(
    meeting_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Delete a meeting and all its attendees/action items.

    An approved meeting is refused with 409: its attendance is part of the
    department's record.
    """
    service = MeetingsService(db)
    try:
        success, error = await service.delete_meeting(
            meeting_id, current_user.organization_id
        )
    except MeetingDeleteRefusedError as e:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(e))
    if not success:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_deleted",
        event_category="meetings",
        severity="warning",
        event_data={"meeting_id": str(meeting_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post("/{meeting_id}/approve", response_model=MeetingResponse)
async def approve_meeting(
    meeting_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Approve meeting minutes"""
    service = MeetingsService(db)
    result, error = await service.approve_meeting(
        meeting_id, current_user.organization_id, current_user.id
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_approved",
        event_category="meetings",
        severity="info",
        event_data={
            "meeting_id": str(meeting_id),
            "title": await audit_title(db, result),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return result


@router.post("/{meeting_id}/reopen", response_model=MeetingResponse)
async def reopen_meeting(
    meeting_id: UUID,
    data: MeetingReopen,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Reopen an approved meeting so its attendance can be corrected.

    The meeting returns to pending approval and must be approved again. The
    reason and the approval it had are kept in the audit trail. A meeting
    approved with its minutes is reopened by reopening the minutes.

    **Requires permission: meetings.manage**
    """
    service = MeetingsService(db)
    result, prior, error = await service.reopen_meeting(
        meeting_id, current_user.organization_id
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_reopened",
        event_category="meetings",
        severity="warning",
        event_data={
            "meeting_id": str(meeting_id),
            "title": await audit_title(db, result),
            "reason": data.reason,
            **(prior or {}),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return result


# ============================================
# Attendee Endpoints
# ============================================


@router.post(
    "/{meeting_id}/attendees",
    response_model=MeetingAttendeeResponse,
    status_code=status.HTTP_201_CREATED,
)
async def add_attendee(
    meeting_id: UUID,
    attendee: MeetingAttendeeCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Add an attendee to a meeting. An approved meeting must be reopened first."""
    service = MeetingsService(db)
    result, error = await service.add_attendee(
        meeting_id,
        current_user.organization_id,
        attendee.model_dump(),
        recorded_by=current_user.id,
    )
    if error:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_attendee_added",
        event_category="meetings",
        severity="info",
        event_data={
            "meeting_id": str(meeting_id),
            "attendee_user_id": str(attendee.user_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return result


@router.delete(
    "/{meeting_id}/attendees/{attendee_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def remove_attendee(
    meeting_id: UUID,
    attendee_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Remove an attendee. An approved meeting must be reopened first."""
    service = MeetingsService(db)
    success, error = await service.remove_attendee(
        meeting_id, attendee_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_attendee_removed",
        event_category="meetings",
        severity="warning",
        event_data={
            "meeting_id": str(meeting_id),
            "attendee_id": str(attendee_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )


# ============================================
# Action Item Endpoints
# ============================================


@router.post(
    "/{meeting_id}/action-items",
    response_model=ActionItemResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_action_item(
    meeting_id: UUID,
    item: ActionItemCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Create an action item for a meeting"""
    service = MeetingsService(db)
    result, error = await service.create_action_item(
        meeting_id, current_user.organization_id, item.model_dump(exclude_none=True)
    )
    if error or result is None:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_action_item_created",
        event_category="meetings",
        severity="info",
        event_data={"meeting_id": str(meeting_id), "action_item_id": str(result.id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return result


@router.patch("/action-items/{item_id}", response_model=ActionItemResponse)
async def update_action_item(
    item_id: UUID,
    item: ActionItemUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Update an action item"""
    service = MeetingsService(db)
    update_data = item.model_dump(exclude_unset=True)
    result, error = await service.update_action_item(
        item_id, current_user.organization_id, update_data
    )
    if error:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_action_item_updated",
        event_category="meetings",
        severity="info",
        event_data={
            "action_item_id": str(item_id),
            "changed_fields": sorted(update_data.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return result


@router.delete("/action-items/{item_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_action_item(
    item_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """Delete an action item"""
    service = MeetingsService(db)
    success, error = await service.delete_action_item(
        item_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(
            status_code=400, detail=safe_error_detail(ValueError(error))
        )

    await log_audit_event(
        db=db,
        event_type="meeting_action_item_deleted",
        event_category="meetings",
        severity="warning",
        event_data={"action_item_id": str(item_id)},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.get("/action-items/open", response_model=list[ActionItemResponse])
async def get_open_action_items(
    assigned_to: UUID | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.view", "minutes.view")),
):
    """Get all open action items"""
    service = MeetingsService(db)
    items = await service.get_open_action_items(
        current_user.organization_id,
        assigned_to,
        member_visible_only=_member_view_only(current_user),
    )
    return items


# ============================================
# Summary Endpoint
# ============================================


@router.get("/stats/summary", response_model=MeetingsSummary)
async def get_meetings_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.view", "minutes.view")),
):
    """Get meetings module summary statistics"""
    service = MeetingsService(db)
    return await service.get_summary(
        current_user.organization_id,
        member_visible_only=_member_view_only(current_user),
    )


# ============================================
# Attendance Dashboard & Waivers
# ============================================


@router.get("/attendance/dashboard")
async def get_attendance_dashboard(
    period_months: int = Query(
        default=12, ge=1, le=60, description="Look-back period in months"
    ),
    meeting_type: str | None = Query(
        None, description="Filter by meeting type (e.g. 'business')"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """
    Secretary attendance dashboard.

    Shows every active member's meeting attendance percentage, meetings attended,
    waived, absent counts, membership tier, and voting eligibility status.
    This data point feeds into annual membership requirements.

    **Requires permission: meetings.manage**
    """
    from app.services.attendance_dashboard_service import AttendanceDashboardService

    service = AttendanceDashboardService(db)
    return await service.get_dashboard(
        organization_id=current_user.organization_id,
        period_months=period_months,
        meeting_type=meeting_type,
    )


@router.post("/{meeting_id}/attendance-waiver")
async def grant_attendance_waiver(
    meeting_id: UUID,
    body: MeetingAttendanceWaiverGrant,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """
    Grant a meeting attendance waiver to a member.

    The member and the reason are sent as a JSON body, so the reason never
    appears in a URL; it is kept out of the audit log too, since it may be
    medical. A meeting the member missed then does not count against their
    attendance percentage; a meeting they were present at still counts as
    attended (check-in wins).

    An officer cannot excuse themselves: their own request goes to someone
    else to decide. The President may (owner decision, 2026-12-26), since most
    bylaws give that office the authority to approve waivers.

    **Requires permission: meetings.manage**
    """
    user_id = body.user_id
    reason = body.reason
    if is_own_grant(current_user.id, user_id) and not holds_any_position(
        current_user, MEETING_SPEC.self_excusing_slugs
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN, detail=_OWN_MEETING_WAIVER
        )
    # Verify the meeting belongs to this org
    from app.models.meeting import Meeting
    from app.services.attendance_dashboard_service import AttendanceDashboardService

    result = await db.execute(
        select(Meeting)
        .where(Meeting.id == str(meeting_id))
        .where(Meeting.organization_id == str(current_user.organization_id))
    )
    meeting = result.scalar_one_or_none()
    if not meeting:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Meeting not found"
        )

    # Verify the target user belongs to the same organization
    user_result = await db.execute(
        select(User)
        .where(User.id == str(user_id))
        .where(User.organization_id == str(current_user.organization_id))
    )
    if user_result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found in organization",
        )

    service = AttendanceDashboardService(db)
    waiver = await service.grant_waiver(
        meeting_id=str(meeting_id),
        user_id=str(user_id),
        organization_id=str(current_user.organization_id),
        granted_by=str(current_user.id),
        reason=reason,
    )

    await log_audit_event(
        db=db,
        event_type="meeting_attendance_waiver_granted",
        event_category="meetings",
        severity="warning",
        # Ids only: the reason may be medical, and the member's request, when
        # there was one, keeps it encrypted (CLAUDE.md pitfall #33).
        event_data={
            "meeting_id": str(meeting_id),
            "meeting_title": await audit_title(db, meeting),
            "user_id": str(user_id),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return waiver


@router.get("/{meeting_id}/attendance-waivers")
async def list_attendance_waivers(
    meeting_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """
    List all attendance waivers for a meeting.

    **Requires permission: meetings.manage**
    """
    from app.models.meeting import Meeting
    from app.services.attendance_dashboard_service import AttendanceDashboardService

    # Verify the meeting belongs to this org before disclosing waiver data
    result = await db.execute(
        select(Meeting)
        .where(Meeting.id == str(meeting_id))
        .where(Meeting.organization_id == str(current_user.organization_id))
    )
    if result.scalar_one_or_none() is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Meeting not found"
        )

    service = AttendanceDashboardService(db)
    waivers = await service.list_waivers(
        meeting_id=str(meeting_id),
        organization_id=str(current_user.organization_id),
    )
    # The reason may be medical (see the grant above): reading another
    # member's is logged as waiver request reads are (owner decision
    # 2026-11-30, HIPAA §164.312(b)). Ids only, never the text.
    read = [w["attendee_id"] for w in waivers if w["user_id"] != str(current_user.id)]
    if read:
        await log_audit_event(
            db=db,
            event_type="meeting_attendance_waivers_read",
            event_category="meetings",
            severity="info",
            event_data={
                "meeting_id": str(meeting_id),
                "attendee_ids": read,
                "record_count": len(read),
            },
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return waivers


# ============================================
# Cross-module Bridges
# ============================================


@router.post("/from-event/{event_id}", status_code=201)
async def create_meeting_from_event(
    event_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
):
    """
    Create a Meeting record from a completed business_meeting Event.
    Automatically imports attendees from Event check-in data (EventRSVP).

    **Requires permission: meetings.manage**
    """
    service = MeetingsService(db)
    meeting, error = await service.create_from_event(
        event_id=event_id,
        organization_id=current_user.organization_id,
        created_by=current_user.id,
    )
    if error or meeting is None:
        # MM-10: `error` here can be the service's own bare str(exception) —
        # not a ValueError instance safe_error_detail() can pattern-check —
        # so it must go through sanitize_error_message() (the helper built
        # for exactly this "raw service-layer string" shape, already used by
        # inventory.py/medical_supplies.py) rather than reach the client raw.
        raise HTTPException(
            status_code=400 if error and "already exists" in error else 404,
            detail=sanitize_error_message(error or ""),
        )

    await log_audit_event(
        db=db,
        event_type="meeting_created_from_event",
        event_category="meetings",
        severity="info",
        event_data={
            "meeting_id": meeting.id,
            "event_id": str(event_id),
            "title": await audit_title(db, meeting),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )

    return {
        "id": meeting.id,
        "title": meeting.title,
        "meeting_date": (
            meeting.meeting_date.isoformat() if meeting.meeting_date else None
        ),
        "status": (
            meeting.status.value
            if hasattr(meeting.status, "value")
            else str(meeting.status)
        ),
        "event_id": meeting.event_id,
        "message": "Meeting created from event with attendees imported from check-in data",
    }
