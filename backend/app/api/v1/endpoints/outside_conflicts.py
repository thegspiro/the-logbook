"""
Outside Conflicts API

Records that came over from another application's database, or were already
here, and differ between the two. The Logbook's stays as it is until a person
decides.

Mounted at ``/api/v1/integrations/outside-database/conflicts`` behind the
integrations module gate. Every route requires
``integrations.historical_import``, like the rest of that connection.
"""

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.utils import safe_error_detail
from app.models.user import User
from app.schemas.outside_conflicts import (
    ConflictDecision,
    ConflictList,
    ConflictView,
)
from app.services.outside_conflict_service import OutsideConflictService

router = APIRouter()


async def _listed(
    service: OutsideConflictService, organization_id: str
) -> ConflictList:
    total, found = await service.open_ones(organization_id)
    return ConflictList(total=total, conflicts=[ConflictView(**c) for c in found])


@router.get("", response_model=ConflictList)
async def list_outside_conflicts(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> ConflictList:
    """Records that differ and wait for a decision.

    Requires permission: integrations.historical_import
    """
    return await _listed(OutsideConflictService(db), str(current_user.organization_id))


@router.post("/{conflict_id}/settle", response_model=ConflictList)
async def settle_outside_conflict(
    conflict_id: str,
    payload: ConflictDecision,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("integrations.historical_import")),
) -> ConflictList:
    """Keep The Logbook's record, or for a sign-up record the other
    application's answer. Returns what is still open.

    Requires permission: integrations.historical_import
    """
    user_id = str(current_user.id)
    organization_id = str(current_user.organization_id)
    service = OutsideConflictService(db)
    try:
        settled = await service.settle(
            organization_id, user_id, conflict_id, payload.use_theirs
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=safe_error_detail(exc)) from exc
    await log_audit_event(
        db,
        "integration.outside_conflict_settled",
        "integrations",
        "info",
        {"source_id": settled.source_id, "use_theirs": payload.use_theirs},
        user_id=user_id,
        organization_id=organization_id,
    )
    await db.commit()
    return await _listed(service, organization_id)
