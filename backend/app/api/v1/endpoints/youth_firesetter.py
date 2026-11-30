"""Juvenile firesetter intervention cases (owner decisions, 2026-11-29).

Every route needs ``youth_firesetter.manage``: the records concern minors, so
nobody else -- not an events manager, not a CRR recorder -- reaches them. Each
read and each write is audited by case id, never by a name.
"""

from typing import Any, Awaitable, Callable, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.user import User
from app.models.youth_firesetter import YouthFiresetterCase
from app.schemas.youth_firesetter import (
    YouthFiresetterCaseCreate,
    YouthFiresetterCaseListResponse,
    YouthFiresetterCaseResponse,
    YouthFiresetterCaseUpdate,
    YouthFiresetterFormOptions,
    YouthFiresetterSessionCreate,
    YouthFiresetterSettingsResponse,
    YouthFiresetterSettingsUpdate,
)
from app.services.youth_firesetter_service import (
    YouthFiresetterService,
    retention_months,
)

router = APIRouter()


async def _audit(db: AsyncSession, user: User, action: str, **details: Any) -> None:
    await log_audit_event(
        db=db,
        event_type=f"youth_firesetter.{action}",
        event_category="events",
        severity="info",
        event_data=details,
        user_id=str(user.id),
        username=user.username,
    )


async def _changed(
    db: AsyncSession,
    user: User,
    action: str,
    run: Callable[[], Awaitable[Any]],
    **details: Any,
) -> Any:
    """Run a write, commit it and audit it; map refusals to HTTP.

    No rollback on a refusal: get_db rolls the session back when the
    HTTPException reaches it, and rolling back here would expire the user.
    """
    try:
        result = await run()
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    await _audit(db, user, action, **details)
    return result


def _row(
    case: YouthFiresetterCase, names: dict[str, str]
) -> YouthFiresetterCaseResponse:
    return YouthFiresetterCaseResponse(
        id=case.id,
        referred_on=case.referred_on,
        referral_source=case.referral_source,
        child_first_name=case.child_first_name,
        child_age=case.child_age,
        guardian_name=case.guardian_name,
        guardian_phone=case.guardian_phone,
        guardian_email=case.guardian_email,
        notes=case.notes,
        referred_on_to=case.referred_on_to,
        status=case.status,
        closed_on=case.closed_on,
        outcome=case.outcome,
        details_cleared=case.details_cleared_at is not None,
        sessions=[
            {
                "id": s.id,
                "held_on": s.held_on,
                "minutes": s.minutes,
                "delivered_by": s.delivered_by,
                "delivered_by_name": (
                    names.get(s.delivered_by, "Former member")
                    if s.delivered_by
                    else None
                ),
            }
            for s in case.sessions
        ],
        created_at=case.created_at,
    )


async def _one(
    db: AsyncSession, service: YouthFiresetterService, org_id: str, user: User, case
) -> YouthFiresetterCaseResponse:
    await _audit(db, user, "case_viewed", case_ids=[case.id])
    return _row(case, await service.member_names(org_id, [case]))


@router.get("/form-options", response_model=YouthFiresetterFormOptions)
async def get_form_options(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    What the case form offers: referral sources, where a child can be referred
    on to, case outcomes, the members who can deliver a session, and how long
    a closed case keeps its details.

    **Requires permission: youth_firesetter.manage**
    """
    data = await YouthFiresetterService(db).form_options(
        str(current_user.organization_id)
    )
    return YouthFiresetterFormOptions(**data)


@router.get("/cases", response_model=YouthFiresetterCaseListResponse)
async def list_cases(
    status: Optional[str] = Query(None, pattern="^(open|closed)$"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    The department's cases, most recently referred first.

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    cases, total = await service.list_cases(
        org_id, status=status, limit=limit, offset=offset
    )
    if cases:
        await _audit(db, current_user, "case_viewed", case_ids=[c.id for c in cases])
    names = await service.member_names(org_id, cases)
    return YouthFiresetterCaseListResponse(
        items=[_row(c, names) for c in cases], total=total
    )


@router.get("/cases/{case_id}", response_model=YouthFiresetterCaseResponse)
async def get_case(
    case_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    One case.

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    try:
        case = await service.get(org_id, case_id)
    except LookupError as e:
        raise HTTPException(status_code=404, detail=str(e))
    return await _one(db, service, org_id, current_user, case)


@router.post("/cases", response_model=YouthFiresetterCaseResponse)
async def create_case(
    body: YouthFiresetterCaseCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    Open a case for a referred child.

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    # Not through _changed: the audit row names the case, whose id exists
    # only once it is created.
    try:
        case = await service.create(org_id, str(current_user.id), body.model_dump())
    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))
    await db.commit()
    await _audit(db, current_user, "case_created", case_ids=[case.id])
    return _row(case, await service.member_names(org_id, [case]))


@router.patch("/cases/{case_id}", response_model=YouthFiresetterCaseResponse)
async def update_case(
    case_id: str,
    body: YouthFiresetterCaseUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    Change a case, close it (status closed, with its close date and outcome)
    or reopen it. Refused once its details have been cleared.

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    updates = body.model_dump(exclude_unset=True)
    case = await _changed(
        db,
        current_user,
        "case_updated",
        lambda: service.update(org_id, case_id, updates),
        case_ids=[case_id],
        fields=sorted(updates),
    )
    return _row(case, await service.member_names(org_id, [case]))


@router.delete("/cases/{case_id}", status_code=204)
async def delete_case(
    case_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    Delete a case and its sessions.

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    await _changed(
        db,
        current_user,
        "case_deleted",
        lambda: service.delete(org_id, case_id),
        case_ids=[case_id],
    )


@router.post("/cases/{case_id}/sessions", response_model=YouthFiresetterCaseResponse)
async def add_session(
    case_id: str,
    body: YouthFiresetterSessionCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    Record a session held for a case. Returns the case.

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    case = await _changed(
        db,
        current_user,
        "session_added",
        lambda: service.add_session(org_id, case_id, body.model_dump()),
        case_ids=[case_id],
    )
    return _row(case, await service.member_names(org_id, [case]))


@router.delete(
    "/cases/{case_id}/sessions/{session_id}",
    response_model=YouthFiresetterCaseResponse,
)
async def delete_session(
    case_id: str,
    session_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    Remove a session from a case. Returns the case.

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    case = await _changed(
        db,
        current_user,
        "session_deleted",
        lambda: service.delete_session(org_id, case_id, session_id),
        case_ids=[case_id],
        session_id=session_id,
    )
    return _row(case, await service.member_names(org_id, [case]))


@router.get("/settings", response_model=YouthFiresetterSettingsResponse)
async def get_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    How long a closed case keeps its identifying details.

    **Requires permission: youth_firesetter.manage**
    """
    service = YouthFiresetterService(db)
    org = await service._organization(str(current_user.organization_id))
    return YouthFiresetterSettingsResponse(retention_months=retention_months(org))


@router.put("/settings", response_model=YouthFiresetterSettingsResponse)
async def update_settings(
    body: YouthFiresetterSettingsUpdate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("youth_firesetter.manage")),
):
    """
    Set how long a closed case keeps its identifying details (1 to 120 months).

    **Requires permission: youth_firesetter.manage**
    """
    org_id = str(current_user.organization_id)
    service = YouthFiresetterService(db)
    months = await _changed(
        db,
        current_user,
        "settings_updated",
        lambda: service.set_retention_months(org_id, body.retention_months),
        retention_months=body.retention_months,
    )
    return YouthFiresetterSettingsResponse(retention_months=months)
