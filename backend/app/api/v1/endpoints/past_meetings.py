"""
Past Meetings API Endpoints

A secretary confirms the attendance of meetings held before The Logbook, so
voting eligibility can be judged from checked records. See
``app/services/past_meeting_service.py`` for the rules.
"""

from typing import Any, Awaitable
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.past_meetings import (
    PastMeetingConfirm,
    PastMeetingCreate,
    PastMeetingDetail,
    PastMeetingList,
    PastMeetingNames,
    PastMeetingNamesResult,
    PastMeetingPending,
    PastMeetingReopen,
    ReviewState,
)
from app.services.past_meeting_service import PastMeetingNotFound, PastMeetingService

router = APIRouter()


async def _answer(work: Awaitable[Any]) -> Any:
    try:
        return await work
    except PastMeetingNotFound as e:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(e))
    except ValueError as e:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST, detail=safe_error_detail(e)
        )


async def _audit(
    db: AsyncSession,
    user: User,
    event_type: str,
    meeting_id: object,
    severity: str = "info",
    **data: Any,
) -> None:
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="meetings",
        severity=severity,
        event_data={"meeting_id": str(meeting_id), **data},
        user_id=str(user.id),
        username=user.username,
    )


async def _detail(
    service: PastMeetingService, db: AsyncSession, meeting_id: UUID, user: User
) -> dict[str, Any]:
    detail: dict[str, Any] = await _answer(service.detail(meeting_id, user))
    # An excusal's reason may be medical, so reading another member's is
    # logged, as the waiver list's reads are. Ids only, never the text.
    read = [
        m["user_id"]
        for m in detail["members"]
        if m["excused_reason"] and m["user_id"] != str(user.id)
    ]
    if read:
        await _audit(
            db,
            user,
            "meeting_attendance_waivers_read",
            meeting_id,
            member_ids=read,
            record_count=len(read),
        )
    return detail


@router.get("", response_model=PastMeetingList)
async def list_past_meetings(
    state: ReviewState = "pending",
    offset: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> Any:
    """Past meetings waiting to be confirmed, confirmed, or marked as not a
    meeting, newest first, with a count of each.

    **Requires permission: meetings.manage**
    """
    return await PastMeetingService(db).list_meetings(
        current_user.organization_id, state, offset=offset, limit=limit
    )


@router.get("/pending-count", response_model=PastMeetingPending)
async def get_pending_count(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("elections.manage", "meetings.manage")
    ),
) -> Any:
    """How many past meetings still need confirming, for the elections pages'
    reminder.

    **Requires permission: elections.manage or meetings.manage**
    """
    return {
        "pending": await PastMeetingService(db).pending_count(
            current_user.organization_id
        )
    }


@router.post("", response_model=PastMeetingDetail, status_code=status.HTTP_201_CREATED)
async def create_past_meeting(
    data: PastMeetingCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> Any:
    """Add a past meeting from the department's own records. It waits to be
    confirmed like an imported one.

    **Requires permission: meetings.manage**
    """
    service = PastMeetingService(db)
    meeting = await _answer(
        service.create(
            current_user.organization_id,
            current_user.id,
            data.meeting_date,
            data.meeting_type,
            data.title,
        )
    )
    meeting_id = meeting.id
    await _audit(
        db,
        current_user,
        "past_meeting_added",
        meeting_id,
        meeting_date=data.meeting_date.isoformat(),
        meeting_type=data.meeting_type.value,
    )
    return await _detail(service, db, meeting_id, current_user)


@router.get("/{meeting_id}", response_model=PastMeetingDetail)
async def get_past_meeting(
    meeting_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> Any:
    """One past meeting and everyone who could be on its roll.

    **Requires permission: meetings.manage**
    """
    return await _detail(PastMeetingService(db), db, meeting_id, current_user)


@router.post("/{meeting_id}/match-names", response_model=PastMeetingNamesResult)
async def match_past_meeting_names(
    meeting_id: UUID,
    data: PastMeetingNames,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> Any:
    """The members a list pasted from the minutes names. Records nothing: the
    secretary checks the ticks and confirms.

    **Requires permission: meetings.manage**
    """
    return {
        "names": await _answer(
            PastMeetingService(db).match(
                meeting_id, current_user.organization_id, data.text
            )
        )
    }


@router.post("/{meeting_id}/confirm", status_code=status.HTTP_204_NO_CONTENT)
async def confirm_past_meeting(
    meeting_id: UUID,
    data: PastMeetingConfirm,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> None:
    """Record the meeting's whole roll and lock it. From then on it counts
    toward voting.

    The officer confirming may be on the roll themselves; the audit trail says
    how they recorded it. They cannot excuse themselves unless they hold the
    office that approves excusals.

    **Requires permission: meetings.manage**
    """
    outcome = await _answer(
        PastMeetingService(db).confirm(
            meeting_id,
            current_user,
            {str(i) for i in data.present_user_ids},
            {str(e.user_id): e.reason for e in data.excused},
        )
    )
    await _audit(
        db,
        current_user,
        "past_meeting_attendance_confirmed",
        meeting_id,
        severity="warning",
        present=outcome.present,
        excused=outcome.excused,
        absent=outcome.absent,
        records_changed=outcome.changed,
        own_attendance=outcome.own_attendance,
    )


@router.post("/{meeting_id}/reopen", status_code=status.HTTP_204_NO_CONTENT)
async def reopen_past_meeting(
    meeting_id: UUID,
    data: PastMeetingReopen,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> None:
    """Unlock a confirmed meeting to correct it. It stops counting toward
    voting until it is confirmed again.

    **Requires permission: meetings.manage**
    """
    await _answer(
        PastMeetingService(db).reopen(meeting_id, current_user.organization_id)
    )
    await _audit(
        db,
        current_user,
        "past_meeting_attendance_reopened",
        meeting_id,
        severity="warning",
        reason=data.reason,
    )


async def _set_dismissed(
    db: AsyncSession, user: User, meeting_id: UUID, dismissed: bool
) -> None:
    await _answer(
        PastMeetingService(db).set_dismissed(
            meeting_id, user.organization_id, dismissed
        )
    )
    await _audit(
        db,
        user,
        "past_meeting_dismissed" if dismissed else "past_meeting_restored",
        meeting_id,
        severity="warning",
    )


@router.post("/{meeting_id}/dismiss", status_code=status.HTTP_204_NO_CONTENT)
async def dismiss_past_meeting(
    meeting_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> None:
    """Say a date was not a meeting. It is kept, never counts, and can be put
    back.

    **Requires permission: meetings.manage**
    """
    await _set_dismissed(db, current_user, meeting_id, True)


@router.post("/{meeting_id}/restore", status_code=status.HTTP_204_NO_CONTENT)
async def restore_past_meeting(
    meeting_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("meetings.manage")),
) -> None:
    """Put a dismissed meeting back on the list to confirm.

    **Requires permission: meetings.manage**
    """
    await _set_dismissed(db, current_user, meeting_id, False)
