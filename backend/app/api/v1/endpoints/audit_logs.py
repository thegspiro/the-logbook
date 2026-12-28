"""
Audit Logs API Endpoints

Read-only access to the tamper-proof audit log for org admins
(`audit.view`). Rows are scoped by the `organization_id` column: stamped
at write time (explicitly or resolved from the acting user) and
backfilled from user_id for rows that predate the column. Platform-level
entries (no org — pre-auth alerts, scheduled jobs with no acting user)
are excluded from the org-scoped view to prevent cross-org leakage.
"""

import re
from datetime import date, datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import TypeAdapter, ValidationError
from sqlalchemy import and_, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import require_permission, user_has_permission
from app.core.audit import MEDICAL_AUDIT_EVENT_TYPES, log_audit_event
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.core.utils import utc_isoformat
from app.models.audit import AuditLog
from app.models.user import User
from app.utils.org_timezone import local_range_utc, resolve_reporting_timezone
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

router = APIRouter()


# Most callers of log_audit_event pass user_id and never username, so the
# stored column is NULL on the bulk of rows and the admin screen attributed
# every action to "system". The actor is resolved from users at read time;
# the join is org-scoped so a user_id from another tenant never resolves.
_ACTOR_USERNAME = func.coalesce(AuditLog.username, User.username)


def _actor_join(stmt: Any, organization_id: str) -> Any:
    return stmt.outerjoin(
        User,
        and_(User.id == AuditLog.user_id, User.organization_id == organization_id),
    )


def _search_clause(search: str) -> Any:
    # Escape LIKE metacharacters so a caller-supplied % / _ is matched
    # literally rather than acting as a wildcard.
    like = like_pattern(search)
    return or_(
        _ACTOR_USERNAME.ilike(like, escape=LIKE_ESCAPE_CHAR),
        AuditLog.event_type.ilike(like, escape=LIKE_ESCAPE_CHAR),
    )


def search_audit_rows(stmt: Any, current_user: User, search: str) -> Any:
    """Narrow a select of audit rows to the ones the list shows for ``search``.

    The audit log file uses it, so the download holds the rows on screen: the
    same match on username or event type, and the same medical rows left out.
    """
    return _actor_join(stmt, str(current_user.organization_id)).where(
        _search_clause(search), audit_rows_visible_to(current_user)
    )


def sees_medical_audit_rows(current_user: User) -> bool:
    """Whether this reader may see medical audit events in full.

    The one rule behind every audit reader and both audit exports, so the
    screen and the files cannot disagree about who sees an override.
    """
    return user_has_permission(current_user, "medical_screening.view")


def audit_rows_visible_to(current_user: User) -> Any:
    """The rows this reader may see: medical events only for medical viewers.

    ``audit.view`` is held by roles, such as treasurer, that may not see
    members' medical status, and an override event says who was not cleared.
    Every endpoint that lists audit rows to an ``audit.view`` holder applies
    this filter; security_monitoring's entries reader imports it from here.
    """
    if sees_medical_audit_rows(current_user):
        return AuditLog.organization_id.isnot(None)
    return AuditLog.event_type.notin_(sorted(MEDICAL_AUDIT_EVENT_TYPES))


def _serialize(entry: AuditLog, actor_username: str | None = None) -> dict[str, Any]:
    return {
        "id": entry.id,
        "timestamp": utc_isoformat(entry.timestamp),
        "event_type": entry.event_type,
        "event_category": entry.event_category,
        "severity": entry.severity.value if entry.severity else None,
        "user_id": entry.user_id,
        "username": entry.username or actor_username,
        "ip_address": entry.ip_address,
        "event_data": entry.event_data or {},
    }


async def _audit_trail_read(
    db: AsyncSession,
    current_user: User,
    request: Request,
    event_type: str,
    event_data: dict[str, Any],
) -> None:
    """Record that someone read the audit trail itself (HIPAA §164.312(b)).

    The trail names members and what was done to their records, so who
    browsed it has to be answerable too. Same event name as the
    /security/audit-logs reader so one search finds both.
    """
    await log_audit_event(
        db=db,
        event_type=event_type,
        event_category="audit",
        severity="info",
        event_data={"queried_by": current_user.username, **event_data},
        user_id=str(current_user.id),
        ip_address=get_client_ip(request),
    )


_BARE_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
_INSTANT = TypeAdapter(datetime)


def _parse_bound(name: str, raw: str | None) -> date | datetime | None:
    """A bare ``YYYY-MM-DD`` as a calendar day, anything else as an instant.

    The two are different questions. A full timestamp, the form the wiki has
    always documented for scripts, names an exact instant and is honoured as
    one. A bare day means the department's whole day: read as UTC midnight it
    filed a department's evening rows under the next day and, as an end
    bound, left the named day out. An instant without an offset is UTC, as
    the stored timestamps are.
    """
    if raw is None:
        return None
    # A blank bound is refused rather than read as omitted: dropping it would
    # answer a wider question than the caller asked. No screen sends one --
    # the client omits an unset filter.
    value = raw.strip()
    try:
        if _BARE_DATE.fullmatch(value):
            return date.fromisoformat(value)
        instant = _INSTANT.validate_python(value)
    except (ValueError, ValidationError):
        raise HTTPException(
            status_code=422,
            detail=f"{name} must be a date (YYYY-MM-DD) or an ISO 8601 timestamp",
        ) from None
    if instant.tzinfo is None:
        return instant.replace(tzinfo=timezone.utc)
    return instant.astimezone(timezone.utc)


@router.get("")
async def list_audit_logs(
    request: Request,
    event_type: str | None = Query(None, max_length=100),
    event_category: str | None = Query(None, max_length=50),
    severity: str | None = Query(None, pattern="^(info|warning|critical)$"),
    user_id: str | None = Query(None, max_length=36),
    search: str | None = Query(
        None, max_length=200, description="Username or event-type substring"
    ),
    start_date: str | None = Query(
        None,
        max_length=40,
        description=(
            "A full timestamp is the earliest instant to include; a bare "
            "YYYY-MM-DD is the first department-calendar day to include"
        ),
    ),
    end_date: str | None = Query(
        None,
        max_length=40,
        description=(
            "A full timestamp is the latest instant to include; a bare "
            "YYYY-MM-DD is the last department-calendar day to include"
        ),
    ),
    up_to_id: int | None = Query(
        None,
        ge=0,
        description=(
            "Leave out entries newer than this id. Send the first page's "
            "anchor_id with every later page so the list holds still"
        ),
    ),
    skip: int = Query(0, ge=0),
    limit: int = Query(50, ge=1, le=500),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
) -> dict[str, Any]:
    """List audit log entries scoped to the caller's organization.

    Filters: event_type, event_category, severity, user_id, search,
    start_date, end_date. Pagination via skip/limit.

    Reading the log adds a row to it, so pages counted from the live top
    repeat a row. ``anchor_id`` in the answer is the newest entry this list
    covers; a caller paging on passes it back as ``up_to_id``.
    """
    org_id = str(current_user.organization_id)
    filters: list[Any] = [
        AuditLog.organization_id == org_id,
        audit_rows_visible_to(current_user),
    ]
    anchor_id = up_to_id
    if anchor_id is None:
        anchor_id = (
            await db.execute(
                select(func.max(AuditLog.id)).where(AuditLog.organization_id == org_id)
            )
        ).scalar() or 0
    filters.append(AuditLog.id <= anchor_id)
    if event_type:
        filters.append(AuditLog.event_type == event_type)
    if event_category:
        filters.append(AuditLog.event_category == event_category)
    if severity:
        filters.append(AuditLog.severity == severity)
    if user_id:
        filters.append(AuditLog.user_id == user_id)
    start = _parse_bound("start_date", start_date)
    end = _parse_bound("end_date", end_date)
    # ``datetime`` subclasses ``date``, so a day is tested for exactly.
    start_day = start if type(start) is date else None
    end_day = end if type(end) is date else None
    if start_day is not None or end_day is not None:
        # Whole days on the department's calendar, end day included: compared
        # as UTC midnight, an evening row fell on the next day and a bare end
        # date left the named day out.
        tz = await resolve_reporting_timezone(db, org_id)
        day_start, day_end = local_range_utc(start_day, end_day, tz)
        if day_start is not None:
            filters.append(AuditLog.timestamp >= day_start)
        if day_end is not None:
            filters.append(AuditLog.timestamp < day_end)
    if isinstance(start, datetime):
        filters.append(AuditLog.timestamp >= start)
    if isinstance(end, datetime):
        filters.append(AuditLog.timestamp <= end)
    if search:
        filters.append(_search_clause(search))

    where_clause = and_(*filters)

    count_result = await db.execute(
        _actor_join(select(func.count()).select_from(AuditLog), org_id).where(
            where_clause
        )
    )
    total = count_result.scalar() or 0

    result = await db.execute(
        _actor_join(select(AuditLog, User.username), org_id)
        .where(where_clause)
        .order_by(AuditLog.timestamp.desc(), AuditLog.id.desc())
        .offset(skip)
        .limit(limit)
    )
    entries = result.all()

    await _audit_trail_read(
        db,
        current_user,
        request,
        "audit_log_queried",
        {
            "filters": {
                "event_type": event_type,
                "event_category": event_category,
                "severity": severity,
                "user_id": user_id,
                "search": search,
            },
            "results_count": len(entries),
        },
    )

    return {
        "logs": [_serialize(e, actor) for e, actor in entries],
        "total": total,
        "skip": skip,
        "limit": limit,
        "anchor_id": anchor_id,
    }


@router.get("/stats")
async def audit_log_stats(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
) -> dict[str, Any]:
    """High-level counts for an admin overview card."""
    base_filter = and_(
        AuditLog.organization_id == str(current_user.organization_id),
        audit_rows_visible_to(current_user),
    )

    total_result = await db.execute(
        select(func.count()).select_from(AuditLog).where(base_filter)
    )
    total = total_result.scalar() or 0

    severity_result = await db.execute(
        select(AuditLog.severity, func.count())
        .where(base_filter)
        .group_by(AuditLog.severity)
    )
    by_severity: dict[str, int] = {}
    for sev, count in severity_result.all():
        key = sev.value if hasattr(sev, "value") else str(sev)
        by_severity[key] = count

    # Every category, not a top ten: the audit page builds its category filter
    # from these keys, and the cap left the quieter ones — integrations,
    # documents, minutes — unselectable (W75). Categories are a small fixed
    # vocabulary, so the full list stays short.
    category_result = await db.execute(
        select(AuditLog.event_category, func.count())
        .where(base_filter)
        .group_by(AuditLog.event_category)
        .order_by(func.count().desc())
    )
    by_category = {category: count for category, count in category_result.all()}

    return {
        "total": total,
        "by_severity": by_severity,
        "by_category": by_category,
    }


@router.get("/{log_id}")
async def get_audit_log_entry(
    log_id: int,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
) -> dict[str, Any]:
    """Fetch a single audit log entry. Org-scoped."""
    org_id = str(current_user.organization_id)
    result = await db.execute(
        _actor_join(select(AuditLog, User.username), org_id).where(
            and_(
                AuditLog.id == log_id,
                AuditLog.organization_id == org_id,
                audit_rows_visible_to(current_user),
            )
        )
    )
    row = result.one_or_none()
    if not row:
        raise HTTPException(status_code=404, detail="Audit log entry not found")
    entry, actor = row
    await _audit_trail_read(
        db,
        current_user,
        request,
        "audit_log_entry_viewed",
        {"log_id": log_id},
    )
    return _serialize(entry, actor)
