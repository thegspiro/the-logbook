"""The department's link shortener: managing links and reading their clicks.

Reading needs ``links.view``; creating, changing and deleting need
``links.manage``. Every write is audited, because a short link on the
department's own address is trusted by whoever receives it and the record of
who pointed it where is the answer to "who sent our members there".

The redirect itself is public and lives in ``app/api/public/short_links.py``.
"""

from datetime import datetime, timezone
from typing import Any, Awaitable, Callable, Optional
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.short_link import ShortLink
from app.models.user import User
from app.schemas.short_link import (
    ShortLinkCreate,
    ShortLinkListResponse,
    ShortLinkResponse,
    ShortLinkStatsResponse,
    ShortLinkUpdate,
)
from app.services.short_link_service import (
    MAX_STATS_DAYS,
    ShortLinkService,
    is_expired,
    short_path,
)
from app.utils.csv_export import for_excel

router = APIRouter()

_NOT_FOUND = "Link not found"


def _to_response(link: ShortLink) -> ShortLinkResponse:
    return ShortLinkResponse(
        id=str(link.id),
        code=link.code,
        short_path=short_path(link.code),
        destination_url=link.destination_url,
        title=link.title,
        is_active=bool(link.is_active),
        expires_at=link.expires_at,
        is_live=bool(link.is_active)
        and not is_expired(link, datetime.now(timezone.utc)),
        click_count=int(link.click_count or 0),
        last_clicked_at=link.last_clicked_at,
        created_by=link.created_by,
        created_at=link.created_at,
        updated_at=link.updated_at,
    )


def _destination_host(url: Optional[str]) -> Optional[str]:
    """The host of a destination, for the audit trail. The full address can
    carry a query string the department would not want copied into a log."""
    if not url:
        return None
    try:
        return urlsplit(url).hostname
    except ValueError:
        return None


async def _changed(
    db: AsyncSession,
    user: User,
    action: str,
    run: Callable[[], Awaitable[ShortLink]],
) -> ShortLink:
    """Run a link write, commit it and audit it; map refusals to HTTP.

    No rollback on a refusal: get_db rolls the session back when the
    HTTPException reaches it, and rolling back here as well would expire the
    signed-in user.
    """
    try:
        link = await run()
    except LookupError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    # Read before the commit: a deleted link is gone from the session after it.
    details: dict[str, Any] = {
        "link_id": str(link.id),
        "code": link.code,
        "destination_host": _destination_host(link.destination_url),
        "is_active": bool(link.is_active),
    }
    await db.commit()
    await log_audit_event(
        db=db,
        event_type=f"short_link.{action}",
        event_category="links",
        severity="info",
        event_data=details,
        user_id=str(user.id),
        username=user.username,
    )
    return link


@router.get("", response_model=ShortLinkListResponse)
async def list_links(
    search: Optional[str] = Query(None, max_length=200),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("links.view", "links.manage")),
):
    """
    The department's short links, newest first, each with its lifetime clicks.

    **Requires permission: links.view or links.manage**
    """
    items, total = await ShortLinkService(db).list_links(
        str(current_user.organization_id), search=search, skip=skip, limit=limit
    )
    return ShortLinkListResponse(
        items=[_to_response(link) for link in items], total=total
    )


@router.post("", response_model=ShortLinkResponse, status_code=201)
async def create_link(
    body: ShortLinkCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("links.manage")),
):
    """
    Shorten an address. Give a short name of your own, or leave it out and one
    is generated.

    **Requires permission: links.manage**
    """
    service = ShortLinkService(db)
    link = await _changed(
        db,
        current_user,
        "created",
        lambda: service.create(
            str(current_user.organization_id),
            str(current_user.id),
            destination_url=body.destination_url,
            title=body.title,
            code=body.code,
            expires_at=body.expires_at,
        ),
    )
    await db.refresh(link)
    return _to_response(link)


@router.get("/{link_id}", response_model=ShortLinkResponse)
async def get_link(
    link_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("links.view", "links.manage")),
):
    """
    One short link.

    **Requires permission: links.view or links.manage**
    """
    link = await ShortLinkService(db).get(str(current_user.organization_id), link_id)
    if link is None:
        raise HTTPException(status_code=404, detail=_NOT_FOUND)
    return _to_response(link)


@router.patch("/{link_id}", response_model=ShortLinkResponse)
async def update_link(
    link_id: str,
    body: ShortLinkUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("links.manage")),
):
    """
    Change where a link goes, its name, whether it is on, or when it expires.
    A field left out is unchanged; a null clears it. The code cannot change.

    **Requires permission: links.manage**
    """
    service = ShortLinkService(db)
    link = await _changed(
        db,
        current_user,
        "updated",
        lambda: service.update_link(
            str(current_user.organization_id),
            link_id,
            body.model_dump(exclude_unset=True),
        ),
    )
    await db.refresh(link)
    return _to_response(link)


@router.delete("/{link_id}", status_code=204)
async def delete_link(
    link_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("links.manage")),
):
    """
    Delete a link and its click history. Its code stops redirecting at once.

    **Requires permission: links.manage**
    """
    service = ShortLinkService(db)
    await _changed(
        db,
        current_user,
        "deleted",
        lambda: service.delete_link(str(current_user.organization_id), link_id),
    )
    return Response(status_code=204)


@router.get("/{link_id}/stats", response_model=ShortLinkStatsResponse)
async def link_stats(
    link_id: str,
    days: int = Query(30, ge=1, le=MAX_STATS_DAYS),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("links.view", "links.manage")),
):
    """
    Clicks on one link over the last `days` days: a daily count, distinct
    visitors, and where the clicks came from. Automated visits are reported
    separately and are not in the totals.

    **Requires permission: links.view or links.manage**
    """
    try:
        data = await ShortLinkService(db).stats(
            str(current_user.organization_id), link_id, days
        )
    except LookupError:
        raise HTTPException(status_code=404, detail=_NOT_FOUND)
    return ShortLinkStatsResponse(**{**data, "link": _to_response(data["link"])})


@router.get("/{link_id}/clicks/export")
async def export_link_clicks(
    link_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("links.view", "links.manage")),
):
    """
    Every stored click on one link as a CSV file.

    **Requires permission: links.view or links.manage**
    """
    service = ShortLinkService(db)
    org_id = str(current_user.organization_id)
    link = await service.get(org_id, link_id)
    if link is None:
        raise HTTPException(status_code=404, detail=_NOT_FOUND)
    content = await service.export_clicks_csv(org_id, link_id)
    return StreamingResponse(
        iter([for_excel(content)]),
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="clicks-{link.code}.csv"'
        },
    )
