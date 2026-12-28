"""
Security Monitoring API Endpoints

Provides endpoints for:
- Security status and metrics
- Alert management
- Log integrity verification
- Audit log query and export
- Intrusion detection status
- Data exfiltration monitoring
"""

import asyncio
import hashlib
import json
import secrets
from datetime import datetime, timezone
from typing import Annotated, Any, AsyncIterator

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from loguru import logger
from pydantic import BeforeValidator
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql import Select
from starlette.types import Receive, Scope, Send

from app.api.dependencies import require_permission, require_stepup
from app.api.v1.endpoints.audit_logs import (
    audit_rows_visible_to,
    search_audit_rows,
    sees_medical_audit_rows,
)
from app.core.audit import (
    MEDICAL_AUDIT_EVENT_TYPES,
    audit_logger,
    get_audit_log_status,
    log_audit_event,
    verify_audit_log_integrity,
)
from app.core.cache import cache_manager
from app.core.config import settings
from app.core.constants import AUDIT_EVENT_DATA_EXPORT
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.core.utils import safe_error_detail, utc_isoformat
from app.models.audit import AuditLog, SeverityLevel
from app.models.user import Organization, User
from app.schemas.security_alert import (
    SecurityAlertResolveRequest,
    WeeklyReportSettings,
)
from app.services.security_monitoring import (
    ALERT_ACTION_ALREADY,
    ALERT_STATES,
    AlertType,
    ThreatLevel,
    security_monitor,
)
from app.utils.org_locks import lock_organization_row
from app.utils.streamed_query import iter_row_batches

router = APIRouter()


def _lower_case(value: Any) -> Any:
    return value.lower() if isinstance(value, str) else value


# Lower-cased before it is checked, so a script that sends ``INFO`` keeps
# working. Anything that is not a severity is refused: an empty list would
# read as "nothing happened".
SeverityFilter = Annotated[
    SeverityLevel | None,
    BeforeValidator(_lower_case),
    Query(description="Filter by severity"),
]


def _fingerprint_session_id(session_id: str | None) -> str | None:
    """Return a non-reversible fingerprint of a session id for the audit export.

    The raw session id is a live-ish session correlation credential; dumping it
    to every `audit.export` holder is needless exposure (SEC-9). A truncated
    SHA-256 lets an investigator still group events by session within an export
    without leaking the actual identifier. session_id is not part of the audit
    hash chain, so replacing it here does not affect offline integrity checks.
    """
    if not session_id:
        return None
    return "sha256:" + hashlib.sha256(session_id.encode("utf-8")).hexdigest()[:16]


@router.get("/status")
async def get_security_status(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Get current security status and metrics

    Returns:
        - Overall security status
        - Log integrity verification results
        - Recent alert counts by severity and type
        - Security metrics and thresholds
    """
    status = await security_monitor.get_security_status(
        db, str(current_user.organization_id)
    )

    await log_audit_event(
        db=db,
        event_type="security_status_viewed",
        event_category="audit",
        severity="info",
        event_data={"viewer": current_user.username},
        user_id=str(current_user.id),
        ip_address=get_client_ip(request),
    )

    return status


@router.get("/alerts")
async def get_security_alerts(
    request: Request,
    limit: int = Query(50, ge=1, le=500),
    threat_level: str | None = Query(None),
    alert_type: str | None = Query(None),
    state: str | None = Query(
        None, description="open, unacknowledged, acknowledged or resolved"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Get recent security alerts

    Query parameters:
        - limit: Maximum number of alerts to return (1-500)
        - threat_level: Filter by threat level (low, medium, high, critical)
        - alert_type: Filter by alert type
        - state: Filter by workflow state (see ``ALERT_STATES``)

    ``counts`` reports the org's open / unacknowledged / acknowledged /
    resolved totals regardless of the filters, so the screen can show how much
    is waiting without a second request.
    """
    # Parse threat level if provided
    threat_level_enum = None
    if threat_level:
        try:
            threat_level_enum = ThreatLevel(threat_level.lower())
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid threat_level. Must be one of: {[t.value for t in ThreatLevel]}",
            )

    # Parse alert type if provided
    alert_type_enum = None
    if alert_type:
        try:
            alert_type_enum = AlertType(alert_type.lower())
        except ValueError:
            raise HTTPException(
                status_code=400,
                detail=f"Invalid alert_type. Must be one of: {[t.value for t in AlertType]}",
            )

    state_value = state.lower() if state else None
    if state_value and state_value not in ALERT_STATES:
        raise HTTPException(
            status_code=400,
            detail=f"Invalid state. Must be one of: {list(ALERT_STATES)}",
        )

    org_id = str(current_user.organization_id)
    alerts = await security_monitor.get_recent_alerts(
        org_id,
        limit=limit,
        threat_level=threat_level_enum,
        alert_type=alert_type_enum,
        db=db,
        state=state_value,
    )
    counts = await security_monitor.count_alerts_by_state(db, org_id)

    # An account-targeted alert stores only the member's id. Name the member
    # for the screen, resolving only ids in this department so a stray
    # foreign id can never surface another department's username.
    member_ids = {a["user_id"] for a in alerts if a.get("user_id")}
    names: dict[str, str] = {}
    if member_ids:
        rows = await db.execute(
            select(User.id, User.username).where(
                User.id.in_(member_ids), User.organization_id == org_id
            )
        )
        names = {str(uid): username for uid, username in rows.all()}
    for alert in alerts:
        alert["username"] = names.get(alert.get("user_id") or "")

    related = await security_monitor.count_related_open(db, org_id)
    for alert in alerts:
        key = (alert["alert_type"], alert["user_id"], alert["source_ip"])
        # Never 0 for an open alert: it is one of its own group.
        alert["related_open"] = 0 if alert["resolved"] else related.get(key, 1)

    return {"alerts": alerts, "total": len(alerts), "counts": counts}


@router.post("/alerts/{alert_id}/acknowledge")
async def acknowledge_alert(
    alert_id: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
):
    """
    Acknowledge a security alert — "somebody is looking at this".

    409 when it was already acknowledged or resolved: the first officer's
    attribution stays on the record.
    """
    outcome = await security_monitor.acknowledge_alert(
        alert_id, str(current_user.organization_id), db, username=current_user.username
    )

    if outcome is None:
        raise HTTPException(status_code=404, detail="Security alert not found.")
    if outcome == ALERT_ACTION_ALREADY:
        raise HTTPException(
            status_code=409,
            detail="This alert has already been acknowledged.",
        )

    await log_audit_event(
        db=db,
        event_type="security_alert_acknowledged",
        event_category="security",
        severity="info",
        event_data={
            "alert_id": alert_id,
            "acknowledged_by": current_user.username,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        ip_address=get_client_ip(request),
    )

    return {"status": "acknowledged", "alert_id": alert_id}


@router.post("/alerts/{alert_id}/resolve")
async def resolve_alert(
    alert_id: str,
    request: Request,
    body: SecurityAlertResolveRequest = Body(
        default_factory=SecurityAlertResolveRequest
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
):
    """
    Mark a security alert as resolved, with an optional note of what was found.

    ``include_related`` also resolves every other open alert of the same type,
    member and address, with the same note.

    409 when it is already resolved — a resolution is not rewritten.
    """
    outcome = await security_monitor.resolve_alert(
        alert_id,
        str(current_user.organization_id),
        db,
        username=current_user.username,
        note=body.note,
    )

    if outcome is None:
        raise HTTPException(status_code=404, detail="Security alert not found.")
    if outcome == ALERT_ACTION_ALREADY:
        raise HTTPException(
            status_code=409,
            detail="This alert has already been resolved.",
        )

    related_ids: list[str] = []
    if body.include_related:
        related_ids = await security_monitor.resolve_related_alerts(
            alert_id,
            str(current_user.organization_id),
            db,
            username=current_user.username,
            note=body.note,
        )

    await log_audit_event(
        db=db,
        event_type="security_alert_resolved",
        event_category="security",
        severity="info",
        event_data={
            "alert_id": alert_id,
            "resolved_by": current_user.username,
            "resolution_note": body.note,
            "related_alert_ids": related_ids,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        ip_address=get_client_ip(request),
    )

    return {
        "status": "resolved",
        "alert_id": alert_id,
        "resolved_count": 1 + len(related_ids),
    }


@router.get("/download-activity")
async def list_monitored_exports(
    limit: int = Query(50, ge=1, le=200),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Recent data exports by members of this organization.

    Every completed request to an export route is recorded by
    ``SecurityMonitoringMiddleware`` as a ``data_export`` audit event holding
    who, which route, when, from where and how many bytes — never the exported
    content or the query string, which can carry search terms naming members.
    """
    org_id = str(current_user.organization_id)
    # The middleware records the member's id and no username, so the name is
    # resolved here, through an org-scoped join as audit_logs.py does; the
    # Member column read "—" on every row.
    rows = (
        await db.execute(
            select(AuditLog, User.username)
            .outerjoin(
                User,
                and_(User.id == AuditLog.user_id, User.organization_id == org_id),
            )
            .where(
                AuditLog.event_type == AUDIT_EVENT_DATA_EXPORT,
                AuditLog.organization_id == org_id,
            )
            .order_by(AuditLog.id.desc())
            .limit(limit)
        )
    ).all()
    return {
        "exports": [
            {
                "id": row.id,
                "timestamp": utc_isoformat(row.timestamp),
                "user_id": row.user_id,
                "username": row.username or member_name,
                "ip_address": row.ip_address,
                "endpoint": (row.event_data or {}).get("endpoint"),
                "method": (row.event_data or {}).get("method"),
                "bytes": (row.event_data or {}).get("bytes"),
            }
            for row, member_name in rows
        ]
    }


@router.get("/audit-log/integrity")
async def verify_audit_integrity(
    request: Request,
    # Row ids start at 1; a 0 bound names no row and is refused rather than
    # read as "no bound".
    start_id: int | None = Query(
        None, ge=1, description="Start log ID for range check"
    ),
    end_id: int | None = Query(None, ge=1, description="End log ID for range check"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Verify audit log integrity

    This endpoint performs cryptographic verification of the audit log hash chain.
    Any tampering with historical logs will be detected.

    Query parameters:
        - start_id: Optional start log ID for range verification
        - end_id: Optional end log ID for range verification
    """
    result = await verify_audit_log_integrity(db, start_id, end_id)

    # The verification itself is logged in verify_audit_log_integrity

    return {
        "verified": result["verified"],
        "total_checked": result["total_checked"],
        "pending_seal": result.get("pending_seal", 0),
        "first_id": result.get("first_id"),
        "last_id": result.get("last_id"),
        "errors": result.get("errors", []),
        "message": (
            "Audit log integrity verified"
            if result["verified"]
            else "INTEGRITY FAILURE DETECTED"
        ),
    }


@router.get("/audit-log/status")
async def get_audit_status(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Get audit log status and statistics
    """
    status = await get_audit_log_status(db)
    return status


@router.post("/audit-log/checkpoint")
async def create_audit_checkpoint(
    request: Request,
    first_log_id: int = Query(..., description="First log ID to include"),
    last_log_id: int = Query(..., description="Last log ID to include"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
):
    """
    Create an integrity checkpoint for a range of audit logs

    This creates a cryptographic snapshot (Merkle root) that can be used
    to verify the integrity of historical logs.
    """
    try:
        checkpoint = await audit_logger.create_checkpoint(db, first_log_id, last_log_id)

        await log_audit_event(
            db=db,
            event_type="audit_checkpoint_created",
            event_category="audit",
            severity="info",
            event_data={
                "checkpoint_id": checkpoint.id,
                "first_log_id": first_log_id,
                "last_log_id": last_log_id,
                "total_entries": checkpoint.total_entries,
                "merkle_root": checkpoint.merkle_root,
                "created_by": current_user.username,
            },
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        return {
            "checkpoint_id": checkpoint.id,
            "first_log_id": checkpoint.first_log_id,
            "last_log_id": checkpoint.last_log_id,
            "total_entries": checkpoint.total_entries,
            "merkle_root": checkpoint.merkle_root,
            "checkpoint_hash": checkpoint.checkpoint_hash,
            "created_at": utc_isoformat(checkpoint.created_at),
        }

    except ValueError as e:
        raise HTTPException(status_code=400, detail=safe_error_detail(e))


@router.post("/audit-log/rehash")
async def rehash_audit_chain(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
    _stepup: User = Depends(require_stepup),
):
    """
    Recompute the audit log hash chain

    This is a recovery operation that repairs legacy (unkeyed) hashes in the
    single, cross-organization audit chain. Use when integrity verification
    fails due to the historical hash-computation bug (not tampering). Keyed
    rows are never rewritten — a keyed mismatch fails closed.

    Break-glass only: because it rewrites the shared cross-org chain, it stays
    disabled (403) until a server operator sets ``AUDIT_ALLOW_CHAIN_REHASH``.
    Requires audit.export permission and is itself audit-logged.
    """
    if not settings.AUDIT_ALLOW_CHAIN_REHASH:
        raise HTTPException(
            status_code=403,
            detail=(
                "Audit-chain rehash is disabled. It rewrites the shared "
                "cross-organization audit chain and must be enabled by a "
                "server operator (AUDIT_ALLOW_CHAIN_REHASH) as a break-glass "
                "recovery step."
            ),
        )
    try:
        count = await audit_logger.rehash_chain(db)

        await log_audit_event(
            db=db,
            event_type="audit_chain_rehashed",
            event_category="security",
            severity="critical",
            event_data={
                "rehashed_by": current_user.username,
                "entries_rehashed": count,
            },
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        await db.commit()

        return {
            "status": "completed",
            "entries_rehashed": count,
            "message": (
                f"Rehashed {count} legacy audit log entries"
                if count > 0
                else "All hashes are already correct"
            ),
        }

    except ValueError as e:
        # rehash_chain fails closed on a keyed-row mismatch (a real integrity
        # signal it refuses to launder) — surface it as a conflict, not a 500.
        raise HTTPException(status_code=409, detail=safe_error_detail(e))
    except Exception as e:
        raise HTTPException(status_code=500, detail=safe_error_detail(e))


@router.get("/audit-log/entries")
async def get_audit_log_entries(
    request: Request,
    event_type: str | None = Query(None, description="Filter by event type"),
    event_category: str | None = Query(None, description="Filter by category"),
    severity: SeverityFilter = None,
    user_id: str | None = Query(None, description="Filter by user ID"),
    skip: int = Query(0, ge=0, description="Number of entries to skip"),
    limit: int = Query(100, ge=1, le=500, description="Max entries to return"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Query audit log entries with filtering

    Returns paginated audit log entries for administrator review.
    All queries are themselves audit-logged.
    """
    # Tenant isolation: scope by the AuditLog.organization_id column — the
    # write-time org stamp — matching the canonical audit_logs.py endpoint.
    # (An earlier comment here wrongly claimed AuditLog has no organization_id
    # column; it does, and the user-id-membership subquery it justified diverged
    # from the canonical filter — it dropped org-stamped system rows with a NULL
    # user_id and resolved membership from the user's *current* org rather than
    # the row's stamp.) Without this, any org's leadership could read every
    # organization's audit trail.
    org_filter = and_(
        AuditLog.organization_id == str(current_user.organization_id),
        audit_rows_visible_to(current_user),
    )

    query = select(AuditLog).where(org_filter).order_by(AuditLog.id.desc())
    count_query = select(func.count()).select_from(AuditLog).where(org_filter)

    if event_type:
        query = query.where(AuditLog.event_type == event_type)
        count_query = count_query.where(AuditLog.event_type == event_type)
    if event_category:
        query = query.where(AuditLog.event_category == event_category)
        count_query = count_query.where(AuditLog.event_category == event_category)
    if severity:
        query = query.where(AuditLog.severity == severity)
        count_query = count_query.where(AuditLog.severity == severity)
    if user_id:
        query = query.where(AuditLog.user_id == user_id)
        count_query = count_query.where(AuditLog.user_id == user_id)

    count_result = await db.execute(count_query)
    total = count_result.scalar() or 0

    result = await db.execute(query.offset(skip).limit(limit))
    logs = result.scalars().all()

    await log_audit_event(
        db=db,
        event_type="audit_log_queried",
        event_category="audit",
        severity="info",
        event_data={
            "queried_by": current_user.username,
            "filters": {
                "event_type": event_type,
                "event_category": event_category,
                "severity": severity.value if severity else None,
                "user_id": user_id,
            },
            "results_count": len(logs),
        },
        user_id=str(current_user.id),
        ip_address=get_client_ip(request),
    )

    return {
        "entries": [
            {
                "id": log.id,
                "timestamp": utc_isoformat(log.timestamp),
                "event_type": log.event_type,
                "event_category": log.event_category,
                "severity": (
                    log.severity.value
                    if hasattr(log.severity, "value")
                    else log.severity
                ),
                "user_id": log.user_id,
                "username": log.username,
                "ip_address": log.ip_address,
                "event_data": log.event_data,
                "current_hash": log.current_hash,
            }
            for log in logs
        ],
        "total": total,
        "skip": skip,
        "limit": limit,
    }


@router.get("/audit-log/export")
async def export_audit_logs(
    request: Request,
    event_type: str | None = Query(None, description="Filter by event type"),
    event_category: str | None = Query(None, description="Filter by category"),
    severity: SeverityFilter = None,
    start_id: int | None = Query(None, description="Start log ID"),
    end_id: int | None = Query(None, description="End log ID"),
    limit: int = Query(1000, ge=1, le=10000, description="Max entries to export"),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
    _stepup: User = Depends(require_stepup),
):
    """
    Export audit logs for backup and compliance purposes

    Returns audit log entries with full hash chain data for
    offline integrity verification. Requires audit.export permission.
    """
    # Tenant isolation: scope the export by the AuditLog.organization_id column
    # (see the entries handler above). Exporting the full cross-tenant audit
    # trail would leak every organization's usernames, IPs, and event payloads.
    org_filter = AuditLog.organization_id == str(current_user.organization_id)

    query = select(AuditLog).where(org_filter).order_by(AuditLog.id)

    if event_type:
        query = query.where(AuditLog.event_type == event_type)
    if event_category:
        query = query.where(AuditLog.event_category == event_category)
    if severity:
        query = query.where(AuditLog.severity == severity)
    if start_id:
        query = query.where(AuditLog.id >= start_id)
    if end_id:
        query = query.where(AuditLog.id <= end_id)

    result = await db.execute(query.limit(limit))
    logs = result.scalars().all()
    withhold_medical = not sees_medical_audit_rows(current_user)

    await log_audit_event(
        db=db,
        event_type="audit_log_exported",
        event_category="security",
        severity="warning",
        event_data={
            "exported_by": current_user.username,
            "entries_exported": len(logs),
            "filters": {
                "event_type": event_type,
                "event_category": event_category,
                "severity": severity.value if severity else None,
                "start_id": start_id,
                "end_id": end_id,
            },
        },
        user_id=str(current_user.id),
        ip_address=get_client_ip(request),
    )

    return {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "exported_by": current_user.username,
        "total_entries": len(logs),
        "medical_entries_withheld": withhold_medical,
        # serialize_row is the one record format the retention archive and
        # off-host shipping also use. It carries every field the row hash
        # covers (organization_id, the normalized timestamp) plus
        # hash_version and signing_key_id, without which the offline
        # verification this export exists for cannot recompute a hash.
        "entries": [_export_entry(log, withhold_medical) for log in logs],
    }


# What a withheld medical row keeps: its place in the chain and nothing it
# says. The export exists for offline verification, so dropping the row would
# leave a hole the verifier cannot tell from tampering; with these fields the
# links either side of it still check, and only this one row's own hash
# cannot be recomputed by a reader who may not see it.
_WITHHELD_ROW_FIELDS = (
    "id",
    "organization_id",
    "chain_seq",
    "previous_hash",
    "current_hash",
    "hash_version",
    "signing_key_id",
)


def _export_entry(log: AuditLog, withhold_medical: bool) -> dict[str, Any]:
    entry = audit_logger.serialize_row(log)
    if withhold_medical and log.event_type in MEDICAL_AUDIT_EVENT_TYPES:
        withheld = {field: entry[field] for field in _WITHHELD_ROW_FIELDS}
        withheld["withheld"] = True
        return withheld
    entry["username"] = log.username
    # Neither field is in the row hash; the raw session id is a bearer
    # credential and leaves only as its fingerprint.
    entry["session_id"] = _fingerprint_session_id(log.session_id)
    return entry


# One full-history export per organization at a time. Each holds a database
# connection for as long as its stream runs, so concurrent ones could take the
# whole pool. The claim is a lease: the stream renews it with every batch and
# stops if it was lost, and the response renews it on a timer as well, since a
# client that stops reading parks the stream inside a send, between batches,
# for as long as it likes. So an export cannot outlive its claim and let a
# second one start beside it. The TTL frees a claim whose holder died (a
# killed worker) without waiting for a release that will never run.
_EXPORT_CLAIM_TTL_SECONDS = 30 * 60
_EXPORT_CLAIM_RENEW_SECONDS = _EXPORT_CLAIM_TTL_SECONDS / 3
_local_export_claims: dict[str, str] = {}

# Both compare the token inside Redis, so a claim that expired and went to
# another export between a read and a write is never renewed or deleted.
_RENEW_CLAIM_LUA = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then "
    "return redis.call('expire', KEYS[1], ARGV[2]) else return 0 end"
)
_RELEASE_CLAIM_LUA = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then "
    "return redis.call('del', KEYS[1]) else return 0 end"
)


class _ExportClaimLost(RuntimeError):
    """The export's claim expired or was taken while it was streaming."""


def _claim_key(org_id: str) -> str:
    return f"audit_export:{org_id}"


async def _claim_export(org_id: str) -> str | None:
    """Claim the organization's export slot; return its token, or None if taken.

    Redis makes the claim hold across workers. Without Redis the claim is
    per process, which still bounds the exports to one per worker; the dict
    holds at most one entry per organization exporting right now.
    """
    token = secrets.token_hex(16)
    if cache_manager.is_connected and cache_manager.redis_client:
        try:
            taken = await cache_manager.redis_client.set(
                _claim_key(org_id), token, nx=True, ex=_EXPORT_CLAIM_TTL_SECONDS
            )
            return token if taken else None
        except Exception as exc:
            logger.warning("Audit export claim fell back to this process: {!r}", exc)
    if org_id in _local_export_claims:
        return None
    _local_export_claims[org_id] = token
    return token


async def _renew_export(org_id: str, token: str) -> bool:
    """Extend the claim's lease; False if this export no longer holds it."""
    if _local_export_claims.get(org_id) == token:
        return True
    if cache_manager.is_connected and cache_manager.redis_client:
        try:
            renewed = await cache_manager.redis_client.eval(
                _RENEW_CLAIM_LUA,
                1,
                _claim_key(org_id),
                token,
                _EXPORT_CLAIM_TTL_SECONDS,
            )
        except Exception as exc:
            # The claim cannot be checked, but nor can a second export take
            # it while Redis is unreachable; carry on rather than cut the
            # file short.
            logger.warning("Audit export claim renewal failed: {!r}", exc)
            return True
        return bool(renewed)
    return False


async def _release_export(org_id: str, token: str) -> None:
    """Release a claim, but only the one this export took."""
    if _local_export_claims.get(org_id) == token:
        del _local_export_claims[org_id]
    if cache_manager.is_connected and cache_manager.redis_client:
        try:
            await cache_manager.redis_client.eval(
                _RELEASE_CLAIM_LUA, 1, _claim_key(org_id), token
            )
        except Exception as exc:
            logger.warning("Audit export claim release failed: {!r}", exc)


# Strong references to releases still running after their request was
# cancelled: the event loop keeps only weak ones. One entry per abandoned
# export at most, removed as each finishes.
_pending_releases: set[asyncio.Task] = set()


async def _release_export_shielded(org_id: str, token: str) -> None:
    """Release a claim even when the caller is being cancelled.

    Starlette cancels the streaming task when the client disconnects, and on
    the ASGI 2.3 path it does so in a cancel scope that re-cancels every await
    beneath it. An unshielded Redis call there is cancelled before the claim
    is deleted, and the department is refused exports until the TTL lapses.
    """
    task = asyncio.ensure_future(_release_export(org_id, token))
    _pending_releases.add(task)
    task.add_done_callback(_pending_releases.discard)
    await asyncio.shield(task)


async def _keep_export_claimed(org_id: str, token: str) -> None:
    """Renew the claim on a timer until cancelled or the claim is lost."""
    while True:
        await asyncio.sleep(_EXPORT_CLAIM_RENEW_SECONDS)
        if not await _renew_export(org_id, token):
            # The stream's next batch sees the loss too and stops.
            logger.warning("Audit export claim for org {} was lost", org_id)
            return


class _ClaimedExportResponse(StreamingResponse):
    """A streamed export that releases its claim however the response ends.

    The release is here rather than in the body iterator: a client that
    goes away while a chunk is being sent leaves the iterator suspended and
    never closed, so its ``finally`` would not run.
    """

    def __init__(
        self, content: AsyncIterator[str], *, org_id: str, claim: str, **kwargs: Any
    ) -> None:
        super().__init__(content, **kwargs)
        self._org_id = org_id
        self._claim = claim

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        heartbeat = asyncio.ensure_future(
            _keep_export_claimed(self._org_id, self._claim)
        )
        try:
            await super().__call__(scope, receive, send)
        finally:
            heartbeat.cancel()
            await _release_export_shielded(self._org_id, self._claim)


@router.get("/audit-log/export/file")
async def download_audit_log_export(
    request: Request,
    event_type: str | None = Query(None, description="Filter by event type"),
    event_category: str | None = Query(None, description="Filter by category"),
    severity: SeverityFilter = None,
    search: str | None = Query(
        None, max_length=200, description="Username or event-type substring"
    ),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
    _stepup: User = Depends(require_stepup),
):
    """
    Download every matching audit entry as one JSON file.

    Same records and controls as ``GET /audit-log/export``, without its
    10,000-row cap. Requires audit.export and a recent step-up.

    The file is the sealed hash chain up to the moment of the export, in
    chain order and read with one SELECT: paging by id across requests would
    miss an entry that took a lower id but committed after the page that
    passed it, leaving a hole in the chain the file is for. The body is streamed straight from the rows, never parsed by the
    browser, so ``timestamp_nanos`` (19 digits, past a JavaScript number's
    exact range) reaches the file as the integer its row hash covers.

    ``search`` keeps the rows the Audit Log screen lists for the same words.
    A filtered file has gaps in its chain, so verify an unfiltered one.
    """
    org_id = str(current_user.organization_id)
    claim = await _claim_export(org_id)
    if claim is None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=(
                "An audit log export is already running for this department. "
                "Try again when it finishes."
            ),
        )
    try:
        return await _start_export_file(
            request,
            db,
            current_user,
            org_id,
            claim,
            event_type,
            event_category,
            severity,
            search,
        )
    except BaseException:
        await _release_export(org_id, claim)
        raise


async def _start_export_file(
    request: Request,
    db: AsyncSession,
    current_user: User,
    org_id: str,
    claim: str,
    event_type: str | None,
    event_category: str | None,
    severity: SeverityLevel | None,
    search: str | None,
) -> StreamingResponse:
    """Record the export and open its stream; the response releases ``claim``."""
    # The file is the sealed chain up to the last position sealed before this
    # export is recorded, in chain order. A cut by id would not do: ids commit
    # out of order and the sealer chains rows in commit order, so an id cut
    # can keep a row and drop the predecessor its hash names. Positions up to
    # the bound are all sealed and never change, so whenever the stream
    # reads them they form an unbroken prefix. The export's own event, and
    # any row not yet sealed, is sealed later at a higher position.
    sealed_through = (
        await db.scalar(
            select(func.max(AuditLog.chain_seq)).where(
                AuditLog.organization_id == org_id
            )
        )
        or 0
    )
    query = select(AuditLog).where(
        AuditLog.organization_id == org_id,
        AuditLog.chain_seq <= sealed_through,
    )
    if event_type:
        query = query.where(AuditLog.event_type == event_type)
    if event_category:
        query = query.where(AuditLog.event_category == event_category)
    if severity:
        query = query.where(AuditLog.severity == severity)
    if search:
        query = search_audit_rows(query, current_user, search)
    query = query.order_by(AuditLog.chain_seq)

    filters = {
        "event_type": event_type,
        "event_category": event_category,
        "severity": severity.value if severity else None,
        "search": search,
    }
    await log_audit_event(
        db=db,
        event_type="audit_log_exported",
        event_category="security",
        severity="warning",
        event_data={
            "exported_by": current_user.username,
            "format": "file",
            "filters": filters,
        },
        user_id=str(current_user.id),
        organization_id=org_id,
        ip_address=get_client_ip(request),
    )
    # Committed before the body streams: a download the member abandons
    # part-way rolls the request's transaction back, which would otherwise
    # take the record of the export with it.
    await db.commit()

    withhold_medical = not sees_medical_audit_rows(current_user)
    header = {
        "exported_at": datetime.now(timezone.utc).isoformat(),
        "exported_by": current_user.username,
        "filters": filters,
        "chain_seq_through": sealed_through,
        "medical_entries_withheld": withhold_medical,
    }
    return _ClaimedExportResponse(
        _export_file_chunks(db, query, header, org_id, claim, withhold_medical),
        org_id=org_id,
        claim=claim,
        media_type="application/json",
        headers={"Content-Disposition": 'attachment; filename="audit-log.json"'},
    )


async def _export_file_chunks(
    db: AsyncSession,
    query: Select,
    header: dict[str, Any],
    org_id: str,
    claim: str,
    withhold_medical: bool,
) -> AsyncIterator[str]:
    """The export file, one batch of rows at a time.

    ``total_entries`` closes the document because the count is only known
    once the last row is written. The claim is renewed before each batch; a
    stream that lost it stops, leaving a file without its closing count,
    which no reader can take for a complete one.
    """
    yield json.dumps(header)[:-1] + ', "entries": ['
    total = 0
    async for batch in iter_row_batches(db, query, scalars=True):
        if not await _renew_export(org_id, claim):
            logger.warning("Audit export for org {} stopped: claim lost", org_id)
            raise _ExportClaimLost(org_id)
        for log in batch:
            yield ("," if total else "") + json.dumps(
                _export_entry(log, withhold_medical), default=str
            )
            total += 1
    yield f'], "total_entries": {total}}}'


@router.get("/intrusion-detection/status")
async def get_intrusion_detection_status(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Get intrusion detection system status

    Returns current monitoring status including:
    - Tracked sessions
    - Rate limiting violations
    - Brute force detection status
    - Session hijacking detection status
    """
    status = await security_monitor.get_security_status(
        db, str(current_user.organization_id)
    )

    return {
        "monitoring_active": True,
        "tracked_sessions": status["metrics"]["tracked_sessions"],
        "rate_limit_violations": status["metrics"]["active_rate_limit_violations"],
        "external_endpoints_detected": status["metrics"]["external_endpoints_detected"],
        "failed_logins_last_hour": status["metrics"]["failed_logins_last_hour"],
        "thresholds": status["thresholds"],
    }


@router.get("/data-exfiltration/status")
async def get_data_exfiltration_status(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.view")),
):
    """
    Get data exfiltration monitoring status

    Returns:
    - External endpoints that have received data
    - Large data transfer alerts
    - Bulk access patterns
    """
    status = await security_monitor.get_security_status(
        db, str(current_user.organization_id)
    )

    # Get exfiltration-related alerts
    exfil_alerts = await security_monitor.get_recent_alerts(
        str(current_user.organization_id),
        limit=20,
        alert_type=AlertType.DATA_EXFILTRATION,
        db=db,
    )
    external_alerts = await security_monitor.get_recent_alerts(
        str(current_user.organization_id),
        limit=20,
        alert_type=AlertType.EXTERNAL_DATA_TRANSFER,
        db=db,
    )

    return {
        "monitoring_active": True,
        "external_endpoints_detected": status["metrics"]["external_endpoints_detected"],
        "recent_exfiltration_alerts": exfil_alerts,
        "external_transfer_alerts": external_alerts,
        "thresholds": {
            "large_data_export_mb": status["thresholds"]["large_data_export_mb"],
        },
    }


@router.post("/manual-check")
async def trigger_manual_security_check(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(require_permission("audit.export")),
):
    """
    Trigger a manual security check

    Performs:
    - Integrity verification of the newest audit entries (up to 200,000;
      ``integrity.complete`` says whether that was all of them)
    - Review of recent security events
    - Status of all monitoring systems
    """
    integrity_result = await security_monitor.check_recent_log_integrity(db)
    # A person asked for this check, so unlike the status reads it files the
    # alert for a broken chain.
    await security_monitor.report_log_tampering(db, integrity_result)

    status = await security_monitor.get_security_status(
        db, str(current_user.organization_id), integrity=integrity_result
    )

    # Log the manual check
    await log_audit_event(
        db=db,
        event_type="manual_security_check",
        event_category="security",
        severity="info",
        event_data={
            "initiated_by": current_user.username,
            "integrity_verified": integrity_result["verified"],
            "alerts_found": status["alerts"]["total_last_hour"],
        },
        user_id=str(current_user.id),
        ip_address=get_client_ip(request),
    )

    return {
        "check_completed": True,
        "timestamp": status["timestamp"],
        "integrity": {
            "verified": integrity_result["verified"],
            "entries_checked": integrity_result["total_checked"],
            "complete": integrity_result["complete"],
            "errors": len(integrity_result.get("errors", [])),
        },
        "alerts": status["alerts"],
        "metrics": status["metrics"],
        "overall_status": (
            "secure"
            if integrity_result["verified"] and status["alerts"]["total_last_hour"] == 0
            else "requires_attention"
        ),
    }


async def _weekly_report_view(db: AsyncSession, organization: Organization) -> dict:
    from app.services.security_weekly_report import read_schedule, resolve_recipients
    from app.utils.org_timezone import reporting_timezone

    schedule = read_schedule(organization)
    recipients, fallback = await resolve_recipients(db, organization)
    return {
        "enabled": schedule.enabled,
        "weekday": schedule.weekday,
        "hour": schedule.hour,
        "last_sent_at": utc_isoformat(schedule.last_sent_at),
        "timezone": getattr(reporting_timezone(organization), "key", "UTC"),
        "recipient_count": len(recipients),
        "recipients_are_fallback": fallback,
    }


async def _load_own_organization(db: AsyncSession, current_user: User) -> Organization:
    organization = (
        await db.execute(
            select(Organization).where(Organization.id == current_user.organization_id)
        )
    ).scalar_one_or_none()
    if organization is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    return organization


@router.get("/weekly-report")
async def get_weekly_report_settings(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
):
    """The weekly security report's switch, schedule and who receives it."""
    organization = await _load_own_organization(db, current_user)
    return await _weekly_report_view(db, organization)


@router.put("/weekly-report")
async def update_weekly_report_settings(
    data: WeeklyReportSettings,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
):
    """Turn the weekly security report on or off and choose its day and hour."""
    from app.services.security_weekly_report import write_schedule

    organization = await lock_organization_row(db, current_user.organization_id)
    if organization is None:
        raise HTTPException(status_code=404, detail="Organization not found")
    write_schedule(
        organization, enabled=data.enabled, weekday=data.weekday, hour=data.hour
    )
    await db.commit()

    await log_audit_event(
        db=db,
        event_type="security_weekly_report_updated",
        event_category="security",
        severity="info",
        event_data={
            "enabled": data.enabled,
            "weekday": data.weekday,
            "hour": data.hour,
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        ip_address=get_client_ip(request),
    )
    return await _weekly_report_view(db, organization)
