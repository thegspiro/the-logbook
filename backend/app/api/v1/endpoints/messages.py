"""
Department Messages API Endpoints

Internal messaging for department announcements and targeted
communications. Visible on member dashboards.
"""

from datetime import datetime
from typing import NoReturn

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import PaginationParams, get_current_user, require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import ensure_found
from app.models.notification import MessagePriority, MessageTargetType
from app.models.user import User
from app.services.message_delivery_service import deliver_department_message
from app.services.messaging_service import AudienceRefusal, MessagingService

router = APIRouter()


def _raise_message_error(error: str) -> NoReturn:
    """Expose service validation failures as clear client errors."""
    raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=error)


# ============================================
# Pydantic Schemas
# ============================================


class MessageCreate(BaseModel):
    title: str = Field(..., min_length=1, max_length=500)
    body: str = Field(..., min_length=1, max_length=20000)
    # Typed as enums so an invalid priority/target_type is rejected with a 422
    # at the schema layer rather than surfacing as a raw ValueError from the
    # service.
    priority: MessagePriority = MessagePriority.NORMAL
    target_type: MessageTargetType = MessageTargetType.ALL
    target_roles: list[str] | None = None
    target_statuses: list[str] | None = None
    target_member_ids: list[str] | None = None
    is_pinned: bool = False
    is_persistent: bool = False
    requires_acknowledgment: bool = False
    expires_at: datetime | None = None
    # A future value defers publishing (and escalation) until that time.
    scheduled_at: datetime | None = None


class MessageUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=500)
    body: str | None = Field(default=None, min_length=1, max_length=20000)
    priority: MessagePriority | None = None
    target_type: MessageTargetType | None = None
    target_roles: list[str] | None = None
    target_statuses: list[str] | None = None
    target_member_ids: list[str] | None = None
    is_pinned: bool | None = None
    is_active: bool | None = None
    is_persistent: bool | None = None
    requires_acknowledgment: bool | None = None
    expires_at: datetime | None = None
    scheduled_at: datetime | None = None
    # Ask every member to acknowledge again, setting aside those already given.
    ask_again: bool = False


class MessageResponse(BaseModel):
    id: str
    organization_id: str
    title: str
    body: str
    priority: str
    target_type: str
    target_roles: list[str] | None = None
    target_statuses: list[str] | None = None
    target_member_ids: list[str] | None = None
    is_pinned: bool
    is_active: bool
    is_persistent: bool
    requires_acknowledgment: bool
    posted_by: str | None = None
    expires_at: str | None = None
    scheduled_at: str | None = None
    created_at: str | None = None
    updated_at: str | None = None

    model_config = ConfigDict(from_attributes=True)


class InboxMessage(BaseModel):
    id: str
    title: str
    body: str
    priority: str
    target_type: str
    is_pinned: bool
    is_persistent: bool
    requires_acknowledgment: bool
    posted_by: str | None = None
    author_name: str | None = None
    created_at: str | None = None
    expires_at: str | None = None
    is_read: bool
    read_at: str | None = None
    is_acknowledged: bool
    acknowledged_at: str | None = None


class MessageStatsResponse(BaseModel):
    message_id: str
    total_targeted: int
    total_reads: int
    total_acknowledged: int


class DeliveryState(BaseModel):
    """One channel's delivery to one member (MSG-12).

    ``status`` is ``pending`` (being sent), ``delivered``, ``retrying`` (a
    failed or held-back attempt, tried again at ``next_attempt_at``) or
    ``failed`` (retries spent, or the message can no longer go out).
    """

    status: str
    attempts: int
    next_attempt_at: str | None = None
    delivered_at: str | None = None
    error: str | None = None


class AckReportRecipient(BaseModel):
    user_id: str
    name: str
    status: str | None = None
    is_read: bool
    read_at: str | None = None
    is_acknowledged: bool
    acknowledged_at: str | None = None
    # Given before members were last asked to acknowledge again; it no longer
    # counts as acknowledging the message.
    previous_acknowledged_at: str | None = None
    # Declared, not incidental: the report lists a member whose audience
    # membership was withdrawn after they had already read or acknowledged,
    # because that receipt is the only record they saw the notice — but the
    # totals exclude them. Without this field Pydantic drops the distinction
    # on the way out and the row reads as current audience, leaving the list
    # longer than its own denominator with nothing to explain the gap.
    removed_from_audience: bool = False
    # None when no send was attempted on that channel (no email address, or
    # no SMS for a non-urgent message or a member who has not opted in).
    email_delivery: DeliveryState | None = None
    sms_delivery: DeliveryState | None = None


class AckReportResponse(BaseModel):
    message_id: str
    requires_acknowledgment: bool
    total_targeted: int
    total_read: int
    total_acknowledged: int
    recipients: list[AckReportRecipient]


class RoleOption(BaseModel):
    id: str
    name: str
    slug: str


def _serialize_message(msg) -> dict:
    """Convert a DepartmentMessage ORM object to a response dict"""
    return {
        "id": msg.id,
        "organization_id": msg.organization_id,
        "title": msg.title,
        "body": msg.body,
        "priority": (
            msg.priority.value if hasattr(msg.priority, "value") else str(msg.priority)
        ),
        "target_type": (
            msg.target_type.value
            if hasattr(msg.target_type, "value")
            else str(msg.target_type)
        ),
        "target_roles": msg.target_roles,
        "target_statuses": msg.target_statuses,
        "target_member_ids": msg.target_member_ids,
        "is_pinned": msg.is_pinned,
        "is_active": msg.is_active,
        "is_persistent": msg.is_persistent,
        "requires_acknowledgment": msg.requires_acknowledgment,
        "posted_by": msg.posted_by,
        "expires_at": msg.expires_at.isoformat() if msg.expires_at else None,
        "scheduled_at": msg.scheduled_at.isoformat() if msg.scheduled_at else None,
        "created_at": msg.created_at.isoformat() if msg.created_at else None,
        "updated_at": msg.updated_at.isoformat() if msg.updated_at else None,
    }


# ============================================
# Admin CRUD Endpoints
# ============================================


@router.get("", response_model=dict)
async def list_messages(
    include_inactive: bool = Query(False),
    search: str | None = Query(None),
    priority: MessagePriority | None = Query(None),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """List all department messages (admin view)"""
    service = MessagingService(db)
    messages, total = await service.get_messages(
        organization_id=current_user.organization_id,
        include_inactive=include_inactive,
        search=search,
        priority=priority.value if priority else None,
        skip=pagination.skip,
        limit=pagination.limit,
    )
    return {
        "messages": [_serialize_message(m) for m in messages],
        "total": total,
    }


@router.post("", status_code=status.HTTP_201_CREATED, response_model=MessageResponse)
async def create_message(
    data: MessageCreate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Create a new department message/announcement"""
    service = MessagingService(db)
    message, error = await service.create_message(
        organization_id=current_user.organization_id,
        posted_by=current_user.id,
        title=data.title,
        body=data.body,
        priority=data.priority,
        target_type=data.target_type,
        target_roles=data.target_roles,
        target_statuses=data.target_statuses,
        target_member_ids=data.target_member_ids,
        is_pinned=data.is_pinned,
        is_persistent=data.is_persistent,
        requires_acknowledgment=data.requires_acknowledgment,
        expires_at=data.expires_at,
        scheduled_at=data.scheduled_at,
    )
    if error or message is None:
        _raise_message_error(error or "An unexpected error occurred")
    await log_audit_event(
        db=db,
        event_type="message_created",
        event_category="messages",
        severity="info",
        event_data={
            "message_title": data.title,
            "target_type": data.target_type.value,
            "priority": data.priority.value,
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    # Fan the message out to the channels members actually watch (bell inbox,
    # email for every message, SMS escalation for urgent). Deferred so the POST
    # returns immediately; failures there never affect the created message.
    # Messages scheduled for a future time (scheduled_at still set) are escalated
    # later by the publish task, not now.
    if message.scheduled_at is None:
        background_tasks.add_task(
            deliver_department_message, message.id, current_user.organization_id
        )
    return _serialize_message(message)


@router.get("/roles", response_model=list[RoleOption])
async def get_available_roles(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Get list of roles available for targeting"""
    service = MessagingService(db)
    return await service.get_available_roles(current_user.organization_id)


@router.get("/inbox", response_model=list[InboxMessage])
async def get_inbox(
    include_read: bool = Query(True),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get messages for the current user's inbox (filtered by targeting)"""
    service = MessagingService(db)
    return await service.get_inbox(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        include_read=include_read,
        skip=pagination.skip,
        limit=pagination.limit,
    )


@router.get("/inbox/unread-count")
async def get_unread_count(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get count of unread messages for the current user"""
    service = MessagingService(db)
    count = await service.get_unread_count(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )
    return {"unread_count": count}


@router.get("/inbox/{message_id}", response_model=InboxMessage)
async def get_inbox_message(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get one message from the current user's inbox (member view).

    Declared after /inbox/unread-count so that literal path still wins, and
    kept separate from the admin GET /{message_id} because this one is
    targeting-scoped rather than permission-scoped.
    """
    service = MessagingService(db)
    return ensure_found(
        await service.get_inbox_message(
            organization_id=current_user.organization_id,
            user_id=current_user.id,
            message_id=message_id,
        ),
        "Message",
    )


@router.get("/{message_id}", response_model=MessageResponse)
async def get_message(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Get a specific message (admin view)"""
    service = MessagingService(db)
    message = ensure_found(
        await service.get_message_by_id(message_id, current_user.organization_id),
        "Message",
    )
    return _serialize_message(message)


@router.patch("/{message_id}", response_model=MessageResponse)
async def update_message(
    message_id: str,
    data: MessageUpdate,
    background_tasks: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Update a department message"""
    service = MessagingService(db)
    updates = data.model_dump(exclude_unset=True)
    message, error = await service.update_message(
        message_id, current_user.organization_id, updates
    )
    if isinstance(error, AudienceRefusal):
        # A field error, so the edit form saves the rest and flags the audience.
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail=[{"field": error.field, "message": str(error)}],
        )
    if error or message is None:
        _raise_message_error(error or "An unexpected error occurred")
    if getattr(message, "_published_by_update", False):
        background_tasks.add_task(
            deliver_department_message, message.id, current_user.organization_id
        )
    else:
        # An already-published message whose audience just widened: tell the
        # members who were added, and only them. Without this they were given
        # a recipient row and nothing else — counted as owing an
        # acknowledgment for a notice that never reached them by email, the
        # channel of record.
        newly_targeted = getattr(message, "_newly_targeted", None)
        if newly_targeted:
            background_tasks.add_task(
                deliver_department_message,
                message.id,
                current_user.organization_id,
                set(newly_targeted),
            )
        if getattr(message, "_ack_requested", False):
            background_tasks.add_task(
                deliver_department_message,
                message.id,
                current_user.organization_id,
                ack_requests=True,
            )
    await log_audit_event(
        db=db,
        event_type="message_updated",
        event_category="messages",
        severity="info",
        event_data={
            "message_id": message_id,
            "fields": sorted(updates.keys()),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return _serialize_message(message)


@router.delete("/{message_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_message(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Delete a department message"""
    service = MessagingService(db)
    success, error = await service.delete_message(
        message_id, current_user.organization_id
    )
    if not success:
        raise HTTPException(status_code=400, detail=error)
    await log_audit_event(
        db=db,
        event_type="message_deleted",
        event_category="messages",
        severity="warning",
        event_data={"message_id": message_id},
        user_id=str(current_user.id),
        username=current_user.username,
    )


@router.post("/{message_id}/read")
async def mark_as_read(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark a message as read by the current user"""
    service = MessagingService(db)
    success, error = await service.mark_as_read(
        message_id, current_user.id, current_user.organization_id
    )
    if not success:
        raise HTTPException(status_code=400, detail=error)
    return {"status": "ok"}


@router.post("/{message_id}/clear")
async def clear_message(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Take a standing message off the current user's own dashboard.

    It stays in their Messages list and on every other member's dashboard.
    """
    service = MessagingService(db)
    success, error = await service.clear_message(
        message_id, current_user.id, current_user.organization_id
    )
    if not success:
        _raise_message_error(error or "An unexpected error occurred")
    return {"status": "ok"}


@router.post("/{message_id}/acknowledge")
async def acknowledge_message(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Acknowledge a message (for messages requiring acknowledgment)"""
    service = MessagingService(db)
    success, error, newly_acknowledged = await service.acknowledge_message(
        message_id, current_user.id, current_user.organization_id
    )
    if not success:
        raise HTTPException(status_code=400, detail=error)
    # Acknowledgments are treated as compliance evidence, so record who
    # acknowledged what and when in the audit trail.
    if newly_acknowledged:
        await log_audit_event(
            db=db,
            event_type="message_acknowledged",
            event_category="messages",
            severity="info",
            event_data={"message_id": message_id},
            user_id=str(current_user.id),
            username=current_user.username,
        )
    return {"status": "ok"}


@router.get("/{message_id}/stats", response_model=MessageStatsResponse)
async def get_message_stats(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Get read/acknowledge statistics for a message"""
    service = MessagingService(db)
    stats = await service.get_message_stats(message_id, current_user.organization_id)
    if "error" in stats:
        raise HTTPException(status_code=404, detail=stats["error"])
    return stats


@router.get("/{message_id}/acknowledgments", response_model=AckReportResponse)
async def get_acknowledgment_report(
    message_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Per-recipient read/acknowledgment breakdown for a message.

    Lets leadership see exactly who has and has not acknowledged an
    acknowledgment-required notice (e.g. an SOP change).
    """
    service = MessagingService(db)
    report = await service.get_acknowledgment_report(
        message_id, current_user.organization_id
    )
    if report is None:
        raise HTTPException(status_code=404, detail="Message not found")
    return report
