"""The hours board: each member's hours and calls for the period, in the
lists the department sets up (owner decisions 2026-12-16).

The board itself is open to every signed-in member of the department once it
is switched on; a list the department keeps to leadership is left out of the
answer for a member who holds none of ``LEADERSHIP_PERMISSIONS``. It names
members, ranks and figures only — no contact details — so it is not one of
the PII prefixes kept out of the API cache.
"""

from datetime import date
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    get_current_user,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.security_middleware import check_rate_limit
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.hours_board import (
    HoursBoard,
    HoursBoardOptions,
    HoursBoardSettings,
    HoursBoardStatus,
)
from app.services.hours_board_service import (
    LEADERSHIP_PERMISSIONS,
    MANAGE_PERMISSIONS,
    HoursBoardService,
)
from app.services.suspension_policy import is_suspended

router = APIRouter()

#: Views of the board one member may make a minute. Each period not kept in
#: the cache is worked out from every member's records, and any period back
#: to 1900 can be asked for, so without a limit one account could keep the
#: database busy for everyone. Stepping through periods stays well inside it.
BOARD_VIEWS_PER_MINUTE = 20


@router.get("/status", response_model=HoursBoardStatus)
async def get_hours_board_status(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Whether the department has the board switched on, for the menu.

    **Authentication required**
    """
    try:
        settings = await HoursBoardService(db).get_settings(
            str(current_user.organization_id)
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=safe_error_detail(e))
    return HoursBoardStatus(enabled=settings.enabled and not is_suspended(current_user))


@router.get("", response_model=HoursBoard)
async def get_hours_board(
    request: Request,
    start: Optional[date] = Query(
        None, description="First day of the period; defaults to the current one"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    The board for one period: every list the caller may see, with each
    member's figures in the department's chosen columns.

    **Authentication required.** Lists kept to leadership need any of
    settings.manage, members.manage or reports.view. Not open to a suspended
    member: the suspension withholds members.view and leaves a suspended
    account its own records only, and the board is everyone's. At most
    ``BOARD_VIEWS_PER_MINUTE`` views a minute per member (429).
    """
    if is_suspended(current_user):
        raise HTTPException(
            status_code=403,
            detail="The hours board is not available while your membership is suspended.",
        )
    await check_rate_limit(
        request,
        max_requests=BOARD_VIEWS_PER_MINUTE,
        window_seconds=60,
        lockout_seconds=0,
        scope="hours_board",
        account=str(current_user.id),
        across_addresses=True,
    )
    leadership = [
        p for p in LEADERSHIP_PERMISSIONS if user_has_permission(current_user, p)
    ]
    can_manage = any(p in leadership for p in MANAGE_PERMISSIONS)
    try:
        return await HoursBoardService(db).board(
            str(current_user.organization_id),
            viewer_permissions=leadership,
            can_manage=can_manage,
            start=start,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


@router.get("/settings", response_model=HoursBoardSettings)
async def get_hours_board_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
):
    """
    The board's settings.

    **Requires permission: settings.manage OR members.manage**
    """
    try:
        return await HoursBoardService(db).get_settings(
            str(current_user.organization_id)
        )
    except ValueError as e:
        raise HTTPException(status_code=404, detail=safe_error_detail(e))


@router.put("/settings", response_model=HoursBoardSettings)
async def update_hours_board_settings(
    data: HoursBoardSettings,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
):
    """
    Replace the board's settings. The whole section is written on every save,
    so an omitted list is removed.

    **Requires permission: settings.manage OR members.manage**
    """
    try:
        saved = await HoursBoardService(db).update_settings(
            str(current_user.organization_id), data
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await log_audit_event(
        db=db,
        event_type="organization_settings_updated",
        event_category="administration",
        severity="info",
        event_data={
            "settings_changed": ["hours_board"],
            "enabled": saved.enabled,
            "period": saved.period,
            "lists": len(saved.lists),
        },
        user_id=str(current_user.id),
        username=current_user.username,
    )
    return saved


@router.get("/options", response_model=HoursBoardOptions)
async def get_hours_board_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("settings.manage", "members.manage")
    ),
):
    """
    The member classes, ranks and positions a list may filter on.

    **Requires permission: settings.manage OR members.manage**
    """
    return await HoursBoardService(db).options(str(current_user.organization_id))
