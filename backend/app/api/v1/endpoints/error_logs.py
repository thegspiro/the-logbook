"""
Error Logs API Endpoints

Endpoints for logging and retrieving application errors.
"""

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel, Field, field_validator
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user, require_permission, require_stepup
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.error_codes import catalog_entries
from app.core.error_reporting import is_excluded_client_path, sanitize_path
from app.core.security import is_rate_limited
from app.core.security_middleware import get_client_ip
from app.core.utils import utc_isoformat
from app.models.error_log import ErrorLog
from app.models.user import User
from app.utils.member_names import format_display_name

router = APIRouter()

# Maximum size for the context field (4 KB)
MAX_CONTEXT_SIZE = 4096
# Per-item and aggregate caps for troubleshooting_steps. max_length on the list
# only bounds the item COUNT, not the length of each string, so without these a
# member could POST 20 multi-MB strings and balloon the row / flood the table.
MAX_STEP_LENGTH = 500
MAX_STEPS_TOTAL_SIZE = 4096

# Ingest ceiling per user per window. Deliberately generous — the client
# throttles to 20/minute and collapses duplicates, so a well-behaved session
# never approaches this.
ERROR_LOG_RATE_LIMIT = 120
ERROR_LOG_RATE_WINDOW_SECONDS = 60


async def _affected_users(
    db: AsyncSession, organization_id: str, errors: list[ErrorLog]
) -> dict[str, dict[str, str]]:
    """Resolve the ``user_id`` on each row to a name an administrator knows.

    A truncated UUID identifies nobody: it cannot be searched for, and it does
    not answer the first question asked of a report — is this one member's
    browser or everyone's. Looked up in one batched query rather than per row.

    Org-scoped (pitfall #14a) even though the rows were already scoped: the id
    reaches this query from stored data, so the filter is what keeps a stale or
    mis-stamped row from naming a member of another department.
    """
    user_ids = {e.user_id for e in errors if e.user_id}
    if not user_ids:
        return {}

    result = await db.execute(
        select(
            User.id,
            User.first_name,
            User.last_name,
            User.preferred_name,
            User.username,
        ).where(
            User.id.in_(user_ids),
            User.organization_id == organization_id,
        )
    )
    return {
        str(user_id): {
            "name": format_display_name(first_name, last_name, preferred_name)
            or username,
            "username": username,
        }
        for user_id, first_name, last_name, preferred_name, username in result.all()
    }


def _serialize_error(
    error: ErrorLog, users: dict[str, dict[str, str]]
) -> dict[str, Any]:
    """Row shape shared by the list, stats and export endpoints."""
    user = users.get(error.user_id or "")
    return {
        "id": error.id,
        "error_type": error.error_type,
        "error_message": error.error_message,
        "user_message": error.user_message,
        "troubleshooting_steps": error.troubleshooting_steps or [],
        "context": error.context or {},
        "user_id": error.user_id,
        # Absent when the account has since been deleted; the reader falls
        # back to the id rather than claiming the report had no user.
        "user_name": user["name"] if user else None,
        "user_username": user["username"] if user else None,
        "event_id": error.event_id,
        "created_at": utc_isoformat(error.created_at),
    }


class ErrorLogCreate(BaseModel):
    """Validated schema for error log creation."""

    # error_type is String(50) in the model; cap here so an over-long value is
    # a clean 422 rather than a DB error on insert.
    error_type: str = Field(default="UNKNOWN_ERROR", max_length=50)
    error_message: str = Field(default="", max_length=2000)
    user_message: str | None = Field(default=None, max_length=500)
    troubleshooting_steps: list[str] = Field(default_factory=list, max_length=20)
    context: dict[str, Any] = Field(default_factory=dict)
    # event_id is String(36) in the model; a longer value passed validation
    # and then failed the insert as a 500.
    event_id: str | None = Field(default=None, max_length=36)

    @field_validator("context")
    @classmethod
    def validate_context_size(cls, v: dict[str, Any]) -> dict[str, Any]:
        v = dict(v)
        for key in ("path", "page"):
            if isinstance(v.get(key), str):
                v[key] = sanitize_path(v[key])
        if len(json.dumps(v)) > MAX_CONTEXT_SIZE:
            raise ValueError(f"context must be less than {MAX_CONTEXT_SIZE} bytes")
        return v

    @field_validator("troubleshooting_steps")
    @classmethod
    def validate_steps_size(cls, v: list[str]) -> list[str]:
        if any(len(step) > MAX_STEP_LENGTH for step in v):
            raise ValueError(
                f"each troubleshooting step must be less than "
                f"{MAX_STEP_LENGTH} characters"
            )
        if sum(len(step) for step in v) > MAX_STEPS_TOTAL_SIZE:
            raise ValueError(
                f"troubleshooting steps must total less than "
                f"{MAX_STEPS_TOTAL_SIZE} characters"
            )
        return v


@router.post("/log")
async def log_error(
    data: ErrorLogCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Log an application error.

    Rate-limited per user, not per IP: a fire department's members share one
    public address, so an IP bucket would let one member's failing tab
    suppress everyone else's reports from the same station — silencing the
    page precisely when something is going wrong for the whole crew.

    The cap is well above the client's own throttle (20/minute), so it only
    engages for a client that is ignoring it — a stale build, a hand-rolled
    caller, or a member spamming the endpoint directly. Exceeding it returns
    429 rather than 500, so the client drops the report instead of retrying.
    """
    if await is_rate_limited(
        key=f"error_log:{current_user.id}",
        limit=ERROR_LOG_RATE_LIMIT,
        window_seconds=ERROR_LOG_RATE_WINDOW_SECONDS,
        # Redis down is not a reason to stop accepting error reports; the
        # client-side throttle is still in force and the table is bounded by
        # the retention policy.
        fail_closed=False,
    ):
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many error reports. Please try again later.",
            headers={"Retry-After": str(ERROR_LOG_RATE_WINDOW_SECONDS)},
        )

    # A report about the anonymous side of the suggestion box would store the
    # member who sent it against the route and the second (see
    # EXCLUDED_PATH_PREFIXES). Current clients never send one; this also
    # covers a build cached before they stopped. Discarded quietly, as a 2xx,
    # so the client neither retries it nor reports the refusal.
    path = data.context.get("path")
    if isinstance(path, str) and is_excluded_client_path(path):
        return {"status": "discarded", "id": None}

    error = ErrorLog(
        organization_id=current_user.organization_id,
        error_type=data.error_type,
        error_message=data.error_message,
        user_message=data.user_message,
        troubleshooting_steps=data.troubleshooting_steps,
        context=data.context,
        user_id=str(current_user.id),
        event_id=data.event_id,
    )
    db.add(error)
    await db.commit()
    return {"status": "logged", "id": error.id}


@router.get("")
async def get_errors(
    error_type: str | None = Query(None),
    event_id: str | None = Query(None),
    skip: int = Query(0, ge=0),
    limit: int = Query(100, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """Get error logs with optional filtering"""
    filters = [ErrorLog.organization_id == str(current_user.organization_id)]
    if error_type:
        filters.append(ErrorLog.error_type == error_type)
    if event_id:
        filters.append(ErrorLog.event_id == event_id)

    count_result = await db.execute(
        select(func.count()).select_from(ErrorLog).where(*filters)
    )
    total = count_result.scalar() or 0

    result = await db.execute(
        select(ErrorLog)
        .where(*filters)
        .order_by(ErrorLog.created_at.desc())
        .offset(skip)
        .limit(limit)
    )
    errors = list(result.scalars().all())
    affected = await _affected_users(db, str(current_user.organization_id), errors)

    return {
        "errors": [_serialize_error(e, affected) for e in errors],
        "total": total,
    }


@router.get("/codes")
async def get_error_code_reference(
    current_user: User = Depends(get_current_user),
):
    """The support error-code reference (LB-* codes).

    Static documentation, not log data, so it needs no special permission —
    any signed-in member helping IT troubleshoot can look a code up.
    """
    return {"codes": catalog_entries()}


@router.get("/stats")
async def get_error_stats(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """Get error statistics"""
    filters = [ErrorLog.organization_id == str(current_user.organization_id)]

    total_result = await db.execute(
        select(func.count()).select_from(ErrorLog).where(*filters)
    )
    total = total_result.scalar() or 0

    type_result = await db.execute(
        select(ErrorLog.error_type, func.count())
        .where(*filters)
        .group_by(ErrorLog.error_type)
    )
    by_type = {error_type: count for error_type, count in type_result.all()}

    recent_result = await db.execute(
        select(ErrorLog).where(*filters).order_by(ErrorLog.created_at.desc()).limit(5)
    )
    recent = list(recent_result.scalars().all())
    affected = await _affected_users(db, str(current_user.organization_id), recent)

    return {
        "total": total,
        "by_type": by_type,
        "recent_errors": [_serialize_error(e, affected) for e in recent],
    }


@router.delete("")
async def clear_errors(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.manage")),
    _stepup: User = Depends(require_stepup),
):
    """Clear all error logs for the organization"""
    # Count how many will be deleted for audit trail
    count_result = await db.execute(
        select(func.count())
        .select_from(ErrorLog)
        .where(ErrorLog.organization_id == str(current_user.organization_id))
    )
    deleted_count = count_result.scalar() or 0

    await db.execute(
        delete(ErrorLog).where(
            ErrorLog.organization_id == str(current_user.organization_id)
        )
    )

    # Audit-log the deletion before committing
    await log_audit_event(
        db=db,
        event_type="error_logs_cleared",
        event_category="security",
        severity="warning",
        event_data={
            "cleared_by": current_user.username,
            "organization_id": str(current_user.organization_id),
            "entries_deleted": deleted_count,
        },
        user_id=str(current_user.id),
        ip_address=get_client_ip(request),
    )

    await db.commit()
    return {"status": "cleared", "entries_deleted": deleted_count}


@router.get("/export")
async def export_errors(
    request: Request,
    event_id: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
    _stepup: User = Depends(require_stepup),
):
    """Export error logs"""
    filters = [ErrorLog.organization_id == str(current_user.organization_id)]
    if event_id:
        filters.append(ErrorLog.event_id == event_id)

    result = await db.execute(
        select(ErrorLog)
        .where(*filters)
        .order_by(ErrorLog.created_at.desc())
        .limit(1000)
    )
    errors = list(result.scalars().all())
    affected = await _affected_users(db, str(current_user.organization_id), errors)

    await log_audit_event(
        db=db,
        event_type="error_logs_exported",
        event_category="security",
        severity="info",
        event_data={
            "exported_by": current_user.username,
            "entries_exported": len(errors),
            "event_id_filter": event_id,
        },
        user_id=str(current_user.id),
        ip_address=get_client_ip(request),
    )

    return [_serialize_error(e, affected) for e in errors]
