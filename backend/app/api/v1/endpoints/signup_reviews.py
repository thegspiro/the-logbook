"""
Imported sign-ups for officers to settle.

A sign-up the historical import could not back with recorded time. Shift
sign-ups are for scheduling managers and event sign-ups for event managers, so
each route takes either permission and then holds the caller to the kinds
theirs covers.
"""

from datetime import date
from typing import Any, Dict, FrozenSet, List, Literal, Optional
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import (
    StationAreas,
    get_request_enabled_modules,
    require_permission,
    user_has_permission,
)
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.historical_import import SignupReviewKind
from app.models.user import User
from app.schemas.signup_review import (
    SignupReviewBulk,
    SignupReviewChanged,
    SignupReviewCovered,
    SignupReviewMember,
    SignupReviewPage,
    SignupReviewRecord,
)
from app.services.signup_review_service import (
    SignupReviewNotFound,
    SignupReviewService,
)

router = APIRouter()

_PERMISSIONS = {
    SignupReviewKind.SHIFT.value: "scheduling.manage",
    SignupReviewKind.EVENT.value: "events.manage",
}

# The shared-station area each kind belongs to.
_STATION_AREAS = {
    SignupReviewKind.SHIFT.value: "scheduling",
    SignupReviewKind.EVENT.value: "events",
}


async def get_signup_kinds(
    current_user: User = Depends(
        require_permission("scheduling.manage", "events.manage")
    ),
    enabled: Optional[FrozenSet[str]] = Depends(get_request_enabled_modules),
    station_areas: StationAreas = None,
) -> List[str]:
    """The kinds of sign-up the caller may settle. Shifts belong to
    Scheduling, so they go when the department switches it off; events cannot
    be switched off. A shared station settles only its own areas' kinds."""
    kinds = [k for k, p in _PERMISSIONS.items() if user_has_permission(current_user, p)]
    if enabled is not None and "scheduling" not in enabled:
        kinds = [k for k in kinds if k != SignupReviewKind.SHIFT.value]
    if station_areas is not None:
        kinds = [k for k in kinds if _STATION_AREAS[k] in station_areas]
    if not kinds:
        raise HTTPException(status_code=403, detail="Insufficient permissions")
    return kinds


def _http_error(exc: Exception) -> HTTPException:
    if isinstance(exc, SignupReviewNotFound):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, ValueError):
        return HTTPException(status_code=400, detail=safe_error_detail(exc))
    return HTTPException(status_code=500, detail=safe_error_detail(exc))


async def _audit(
    db: AsyncSession, user: User, action: str, data: Dict[str, Any]
) -> None:
    await log_audit_event(
        db=db,
        event_type=f"imported_signup_{action}",
        event_category="scheduling",
        severity="INFO",
        event_data={"organization_id": str(user.organization_id), **data},
        user_id=str(user.id),
        username=user.username,
    )


@router.get("", response_model=SignupReviewPage)
async def list_signup_reviews(
    kind: Literal["shift", "event"],
    view: Literal["open", "matched", "settled"] = "open",
    member_id: Optional[UUID] = None,
    date_from: Optional[date] = None,
    date_to: Optional[date] = None,
    include_older: bool = False,
    offset: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=100),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.manage", "events.manage")
    ),
    kinds: List[str] = Depends(get_signup_kinds),
):
    """Imported sign-ups with no recorded time, newest first. Those older than
    18 months are counted, and listed only when asked for."""
    if kind not in kinds:
        raise HTTPException(status_code=403, detail="Insufficient permissions")
    try:
        page = await SignupReviewService(db).page(
            str(current_user.organization_id),
            kind,
            view=view,
            member_id=str(member_id) if member_id else None,
            date_from=date_from,
            date_to=date_to,
            include_older=include_older,
            offset=offset,
            limit=limit,
        )
    except Exception as exc:
        raise _http_error(exc)
    # A note may be medical: reading another member's is logged as a meeting
    # waiver's reason is (HIPAA §164.312(b)). Ids only, never the text.
    read = [
        str(item["id"])
        for item in page["items"]
        if item["note"] and str(item["member_id"]) != str(current_user.id)
    ]
    if read:
        await _audit(
            db, current_user, "notes_read", {"review_ids": read, "count": len(read)}
        )
    return page


@router.get("/members", response_model=List[SignupReviewMember])
async def list_signup_cover_members(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.manage", "events.manage")
    ),
    kinds: List[str] = Depends(get_signup_kinds),
):
    """Who can be named as having covered a sign-up: the department's members,
    former ones included. Names only."""
    try:
        return await SignupReviewService(db).members(str(current_user.organization_id))
    except Exception as exc:
        raise _http_error(exc)


@router.post("/bulk", response_model=SignupReviewChanged)
async def settle_signup_reviews(
    payload: SignupReviewBulk,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.manage", "events.manage")
    ),
    kinds: List[str] = Depends(get_signup_kinds),
):
    """Mark sign-ups as not attended, or dismiss them."""
    service = SignupReviewService(db)
    settle = service.mark_absent if payload.action == "absent" else service.dismiss
    ids = [str(i) for i in payload.ids]
    try:
        changed = await settle(
            str(current_user.organization_id),
            ids,
            kinds,
            str(current_user.id),
            payload.note,
        )
    except Exception as exc:
        raise _http_error(exc)
    await _audit(
        db,
        current_user,
        "absent" if payload.action == "absent" else "dismissed",
        {"review_ids": ids, "changed": changed},
    )
    return {"changed": changed}


@router.post("/{review_id}/record", response_model=SignupReviewChanged)
async def record_signup_time(
    review_id: UUID,
    payload: SignupReviewRecord,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.manage", "events.manage")
    ),
    kinds: List[str] = Depends(get_signup_kinds),
):
    """Record the time the member was there. Not for the caller's own
    sign-up."""
    try:
        row = await SignupReviewService(db).record_time(
            str(current_user.organization_id),
            str(review_id),
            kinds,
            str(current_user.id),
            payload.start_at,
            payload.end_at,
            payload.note,
        )
        data = {"review_id": str(review_id), "member_id": str(row.user_id)}
    except Exception as exc:
        raise _http_error(exc)
    await _audit(
        db,
        current_user,
        "time_recorded",
        {
            **data,
            "start_at": payload.start_at.isoformat(),
            "end_at": payload.end_at.isoformat(),
        },
    )
    return {"changed": 1}


@router.post("/{review_id}/covered", response_model=SignupReviewChanged)
async def cover_signup(
    review_id: UUID,
    payload: SignupReviewCovered,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.manage", "events.manage")
    ),
    kinds: List[str] = Depends(get_signup_kinds),
):
    """Move the sign-up to the member who covered it."""
    try:
        await SignupReviewService(db).mark_covered(
            str(current_user.organization_id),
            str(review_id),
            kinds,
            str(current_user.id),
            str(payload.covered_by_user_id),
            payload.note,
        )
    except Exception as exc:
        raise _http_error(exc)
    await _audit(
        db,
        current_user,
        "covered",
        {
            "review_id": str(review_id),
            "covered_by_user_id": str(payload.covered_by_user_id),
        },
    )
    return {"changed": 1}


@router.post("/{review_id}/reopen", response_model=SignupReviewChanged)
async def reopen_signup(
    review_id: UUID,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("scheduling.manage", "events.manage")
    ),
    kinds: List[str] = Depends(get_signup_kinds),
):
    """Take back an officer's answer, and any time it recorded."""
    try:
        await SignupReviewService(db).reopen(
            str(current_user.organization_id), str(review_id), kinds
        )
    except Exception as exc:
        raise _http_error(exc)
    await _audit(db, current_user, "reopened", {"review_id": str(review_id)})
    return {"changed": 1}
