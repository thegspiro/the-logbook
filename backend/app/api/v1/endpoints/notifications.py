"""
Notifications API Endpoints

Endpoints for notification management including rules,
logs, and preferences.
"""

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    PaginationParams,
    get_current_user,
    may_see_clearance_history,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.database import get_db
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.notifications import (
    NotificationLogResponse,
    NotificationLogScope,
    NotificationLogsListResponse,
    NotificationRuleCreate,
    NotificationRuleResponse,
    NotificationRulesListResponse,
    NotificationRuleUpdate,
    NotificationsSummary,
    PushConfigResponse,
    PushSubscriptionCreate,
    PushSubscriptionResponse,
    PushUnsubscribeRequest,
)
from app.services.notifications_service import NotificationsService
from app.services.push_service import PushService, validate_push_endpoint
from app.utils.cursor_pagination import InvalidCursor

router = APIRouter()


# ============================================
# Rule Endpoints
# ============================================


@router.get("/rules", response_model=NotificationRulesListResponse)
async def list_rules(
    category: str | None = None,
    enabled: bool | None = None,
    search: str | None = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.view")),
):
    """List all notification rules for the organization"""
    service = NotificationsService(db)
    rules = await service.get_rules(
        current_user.organization_id,
        category=category,
        enabled=enabled,
        search=search,
    )
    return {
        "rules": rules,
        "total": len(rules),
    }


@router.post(
    "/rules",
    response_model=NotificationRuleResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_rule(
    rule: NotificationRuleCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Create a new notification rule"""
    service = NotificationsService(db)
    rule_data = rule.model_dump(exclude_none=True)
    result, error = await service.create_rule(
        current_user.organization_id, rule_data, current_user.id
    )
    if error:
        raise HTTPException(
            status_code=400, detail=f"Unable to create notification rule. {error}"
        )
    return result


@router.get("/rules/{rule_id}", response_model=NotificationRuleResponse)
async def get_rule(
    rule_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.view")),
):
    """Get a notification rule by ID"""
    service = NotificationsService(db)
    rule = await service.get_rule_by_id(rule_id, current_user.organization_id)
    if not rule:
        raise HTTPException(status_code=404, detail="Notification rule not found")
    return rule


@router.patch("/rules/{rule_id}", response_model=NotificationRuleResponse)
async def update_rule(
    rule_id: UUID,
    rule: NotificationRuleUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Update a notification rule"""
    service = NotificationsService(db)
    update_data = rule.model_dump(exclude_unset=True)
    result, error = await service.update_rule(
        rule_id, current_user.organization_id, update_data
    )
    if error:
        raise HTTPException(
            status_code=400, detail=f"Unable to update notification rule. {error}"
        )
    return result


@router.delete("/rules/{rule_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_rule(
    rule_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Delete a notification rule"""
    service = NotificationsService(db)
    success, error = await service.delete_rule(rule_id, current_user.organization_id)
    if not success:
        raise HTTPException(
            status_code=400, detail=f"Unable to delete notification rule. {error}"
        )


@router.post("/rules/{rule_id}/toggle", response_model=NotificationRuleResponse)
async def toggle_rule(
    rule_id: UUID,
    enabled: bool = True,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Toggle a notification rule on/off"""
    service = NotificationsService(db)
    result, error = await service.toggle_rule(
        rule_id, current_user.organization_id, enabled
    )
    if error:
        raise HTTPException(
            status_code=400, detail=f"Unable to toggle notification rule. {error}"
        )
    return result


# ============================================
# Notification Log Endpoints
# ============================================


def _resolve_log_scope(scope: NotificationLogScope, current_user: User) -> str | None:
    """Translate a requested log ``scope`` into a recipient filter.

    Returns the recipient id to filter on for ``mine``, or ``None`` for the
    org-wide view. The org-wide view is gated on ``notifications.manage``
    rather than ``notifications.view``: ``NotificationLog`` stores the
    ``subject``, ``message`` and ``recipient_email`` of every notification the
    department has sent anyone, so read-only view holders (officers, and
    historically every member) got the body of every colleague's
    notifications. It matches the gate on the org-wide read-all write beside
    it.
    """
    if scope == NotificationLogScope.ORGANIZATION:
        if not user_has_permission(current_user, "notifications.manage"):
            raise CodedHTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "The organization-wide send log requires the "
                    "notifications.manage permission."
                ),
                error_code=ErrorCode.PERM_INSUFFICIENT,
            )
        return None
    return current_user.id


@router.get("/logs", response_model=NotificationLogsListResponse)
async def list_logs(
    channel: str | None = None,
    scope: NotificationLogScope = Query(
        NotificationLogScope.MINE,
        description=(
            "Whose logs to return. 'mine' (default) returns only the caller's "
            "own deliveries; 'organization' returns every recipient's and "
            "requires notifications.manage."
        ),
    ),
    cursor: str | None = Query(
        None,
        description=(
            "Opaque cursor from a previous response's next_cursor. Supersedes "
            "skip; pass back exactly what was returned. A null next_cursor "
            "means the end of the list — the key is always present."
        ),
    ),
    pagination: PaginationParams = Depends(),
    failed: bool = False,
    days: Annotated[int | None, Query(ge=1, le=365)] = None,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List notification logs for the caller, or for the whole organization.

    Authentication alone is enough for the default ``mine`` scope — it is the
    caller's own delivery history, the same standing as ``GET
    /notifications/my``.

    ``failed=true`` keeps only deliveries that recorded an error, within
    whichever scope was asked for, and ``days`` only those sent within that
    many days. The operations dashboard's Notification failures tile links to
    the org-wide view with both, which is exactly the set it counts.

    The org-wide view leaves out staffing clearance messages unless the caller
    may also confirm clearance or manage members.
    """
    recipient_id = _resolve_log_scope(scope, current_user)
    service = NotificationsService(db)
    try:
        logs, total, next_cursor = await service.get_logs(
            current_user.organization_id,
            channel=channel,
            recipient_id=recipient_id,
            skip=pagination.skip,
            limit=pagination.limit,
            cursor=cursor,
            failed_only=failed,
            days=days,
            hide_clearance=recipient_id is None
            and not may_see_clearance_history(current_user),
        )
    except InvalidCursor as exc:
        # The cursor is client-supplied, so a bad one is a bad request. Falling
        # back to the first page would hand the caller rows they already have
        # while they believed they were reading further in.
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))
    return {
        "logs": logs,
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
        "next_cursor": next_cursor,
    }


@router.post("/logs/read-all")
async def mark_all_logs_read(
    scope: NotificationLogScope = Query(
        NotificationLogScope.MINE,
        description=(
            "Whose logs to mark read. 'mine' (default) clears only the "
            "caller's own; 'organization' clears every recipient's and "
            "requires notifications.manage."
        ),
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark notification logs as read.

    The scope mirrors ``GET /logs`` so the Send Log's "Mark all as read"
    clears exactly the rows it displayed.
    """
    recipient_id = _resolve_log_scope(scope, current_user)
    service = NotificationsService(db)
    count = await service.mark_all_logs_read(
        current_user.organization_id,
        recipient_id=recipient_id,
        hide_clearance=recipient_id is None
        and not may_see_clearance_history(current_user),
    )
    return {"marked_read": count}


@router.post("/logs/{log_id}/read", response_model=NotificationLogResponse)
async def mark_notification_read(
    log_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.manage")),
):
    """Mark any organization notification log as read (admin log view).

    Requires ``notifications.manage`` — this is an org-wide write over any
    recipient's log, so it matches the ``/logs/read-all`` gate rather than the
    read-only ``notifications.view``. Members mark their own notifications via
    the ``/my/{log_id}/read`` route (recipient-scoped).
    """
    service = NotificationsService(db)
    result, error = await service.mark_as_read(log_id, current_user.organization_id)
    if error:
        raise HTTPException(
            status_code=400, detail=f"Unable to mark notification as read. {error}"
        )
    return result


# ============================================
# User-Facing Notification Inbox
# ============================================


@router.get("/my", response_model=NotificationLogsListResponse)
async def get_my_notifications(
    include_expired: bool = Query(
        False, description="Include expired notifications (for history view)"
    ),
    include_read: bool = Query(True, description="Include read notifications"),
    cursor: str | None = Query(
        None,
        description=(
            "Opaque cursor from a previous response's next_cursor. Supersedes "
            "skip; pass back exactly what was returned. A null next_cursor "
            "means the end of the list — the key is always present."
        ),
    ),
    pagination: PaginationParams = Depends(),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get the current user's in-app notifications.

    By default, hides expired notifications (e.g., event reminders 24 hours
    after the event). Set include_expired=true for the full history.
    """
    service = NotificationsService(db)
    try:
        logs, total, next_cursor = await service.get_user_notifications(
            organization_id=current_user.organization_id,
            user_id=current_user.id,
            include_expired=include_expired,
            include_read=include_read,
            skip=pagination.skip,
            limit=pagination.limit,
            cursor=cursor,
        )
    except InvalidCursor as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc))
    return {
        "logs": logs,
        "total": total,
        "skip": pagination.skip,
        "limit": pagination.limit,
        "next_cursor": next_cursor,
    }


@router.get("/my/unread-count")
async def get_my_unread_count(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Get count of unread, non-expired in-app notifications for the current user."""
    service = NotificationsService(db)
    count = await service.get_user_unread_count(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )
    return {"unread_count": count}


@router.get("/my/unread-by-category")
async def get_my_unread_counts_by_category(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Count the current user's unread, unpinned in-app notifications per category.

    Feeds the inbox's stacked view. Authentication required; always scoped to
    the caller.
    """
    service = NotificationsService(db)
    counts = await service.get_user_unread_counts_by_category(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )
    return {"categories": counts}


@router.post("/my/read-category")
async def mark_my_category_read(
    category: str = Query(
        ..., min_length=1, max_length=50, description="Notification category"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark every unread, unpinned in-app notification in one category as read.

    Clears one stack in the inbox. Authentication required; always scoped to
    the caller.
    """
    service = NotificationsService(db)
    count = await service.mark_user_category_read(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
        category=category,
    )
    return {"marked_read": count}


@router.post("/my/read-all")
async def mark_all_my_notifications_read(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark all of the current user's unread in-app notifications as read."""
    service = NotificationsService(db)
    count = await service.mark_all_user_notifications_read(
        organization_id=current_user.organization_id,
        user_id=current_user.id,
    )
    return {"marked_read": count}


@router.post("/my/{log_id}/read", response_model=NotificationLogResponse)
async def mark_my_notification_read(
    log_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark one of the current user's notifications as read."""
    service = NotificationsService(db)
    result, error = await service.mark_as_read(
        log_id, current_user.organization_id, current_user.id
    )
    if error:
        raise HTTPException(
            status_code=400, detail=f"Unable to mark notification as read. {error}"
        )
    return result


@router.post("/my/{log_id}/pin", response_model=NotificationLogResponse)
async def toggle_my_notification_pin(
    log_id: UUID,
    pinned: bool = Query(..., description="Pin (true) or unpin (false)"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Pin or unpin one of the current user's notifications."""
    service = NotificationsService(db)
    result, error = await service.toggle_pin(
        log_id, current_user.organization_id, current_user.id, pinned
    )
    if error:
        raise HTTPException(
            status_code=400,
            detail=f"Unable to update notification pin state. {error}",
        )
    return result


# ============================================
# Summary Endpoint
# ============================================


@router.get("/summary", response_model=NotificationsSummary)
async def get_notifications_summary(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("notifications.view")),
):
    """Get notifications module summary statistics"""
    service = NotificationsService(db)
    return await service.get_summary(current_user.organization_id)


# ============================================
# Web Push Subscriptions
# ============================================


@router.get("/push/config", response_model=PushConfigResponse)
async def get_push_config(
    current_user: User = Depends(get_current_user),
) -> PushConfigResponse:
    """Whether this deployment can send push, and the VAPID public key.

    Any authenticated member may read this: the public key is public by
    definition, and the client needs it before it can subscribe.
    """
    if not PushService.is_configured():
        return PushConfigResponse(enabled=False, public_key=None)
    return PushConfigResponse(enabled=True, public_key=settings.VAPID_PUBLIC_KEY)


@router.post(
    "/push/subscribe",
    response_model=PushSubscriptionResponse,
    status_code=status.HTTP_201_CREATED,
)
async def subscribe_to_push(
    payload: PushSubscriptionCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> PushSubscriptionResponse:
    """Register the caller's browser for push.

    Scoped to the caller — a member registers their own device and cannot
    subscribe on someone else's behalf, so there is no id in the payload.
    """
    if not PushService.is_configured():
        raise CodedHTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Push notifications are not configured on this server.",
            error_code=ErrorCode.MSG_NOT_CONFIGURED,
        )
    service = PushService(db)
    try:
        # SSRF guard: the endpoint is a client-supplied URL the server later
        # POSTs to via webpush — reject internal/non-HTTPS targets here, at the
        # boundary where the untrusted value enters.
        validate_push_endpoint(payload.endpoint)
        sub = await service.subscribe(
            organization_id=current_user.organization_id,
            user_id=current_user.id,
            endpoint=payload.endpoint,
            p256dh=payload.keys.p256dh,
            auth=payload.keys.auth,
            user_agent=request.headers.get("user-agent", "")[:500] or None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))

    await log_audit_event(
        db=db,
        event_type="push_subscription_created",
        event_category="notifications",
        severity="info",
        event_data={"push_subscription_id": str(sub.id)},
        user_id=str(current_user.id),
        username=current_user.username,
        organization_id=str(current_user.organization_id),
    )
    return PushSubscriptionResponse(id=str(sub.id), endpoint=sub.endpoint)


@router.post("/push/unsubscribe", status_code=status.HTTP_204_NO_CONTENT)
async def unsubscribe_from_push(
    payload: PushUnsubscribeRequest,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> None:
    """Drop a device endpoint. Scoped to the caller's own org and id, so a
    known endpoint belonging to another tenant — or another member of the
    same department — cannot be deleted by submitting it here."""
    service = PushService(db)
    try:
        await service.unsubscribe(
            organization_id=current_user.organization_id,
            user_id=current_user.id,
            endpoint=payload.endpoint,
        )
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))
