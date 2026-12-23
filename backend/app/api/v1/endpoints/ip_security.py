"""
IP Security API Endpoints

Provides endpoints for:
- IP exception requests (user submits, IT admin approves/rejects/revokes)
- Blocked access attempt logs
- Country block rule management
- Audit trail for IP exceptions
"""

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.dependencies import get_current_user, require_permission, require_stepup
from app.core.audit import log_audit_event
from app.core.config import settings
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.core.utils import ensure_found, handle_service_errors
from app.models.ip_security import (
    BlockedAccessAttempt,
    CountryBlockRule,
    IPException,
    IPExceptionApprovalStatus,
)
from app.models.user import User
from app.schemas.ip_security import (
    BlockedAttemptsListResponse,
    CountryBlockRuleCreate,
    CountryBlockRuleResponse,
    CountryRuleManagementResponse,
    IPExceptionApprove,
    IPExceptionAuditLogResponse,
    IPExceptionListResponse,
    IPExceptionReject,
    IPExceptionRequestCreate,
    IPExceptionResponse,
    IPExceptionRevoke,
)
from app.services.ip_security_service import has_effective_status, ip_security_service
from app.utils.member_names import format_display_name

router = APIRouter()


def _require_country_rule_management() -> None:
    """Guard the platform-wide country-block mutation endpoints.

    Country-block rules are enforced in edge middleware before any tenant
    context exists, against one shared MaxMind DB and one global blocked-country
    set — so a change by any org admin affects EVERY tenant. Runtime management
    is therefore off by default; the platform operator sets the blocklist at
    deploy time via ``BLOCKED_COUNTRIES`` unless
    ``GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT`` is explicitly enabled.
    """
    if not settings.GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT:
        raise HTTPException(
            status_code=403,
            detail=(
                "Runtime country-block management is disabled. The blocked-"
                "country list is a platform-wide edge control affecting every "
                "tenant; set it at deploy time via BLOCKED_COUNTRIES, or enable "
                "GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT to manage it at runtime."
            ),
        )


# =============================================================================
# User: Request IP Exception
# =============================================================================


@router.post("/exceptions", response_model=IPExceptionResponse)
async def request_ip_exception(
    data: IPExceptionRequestCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Submit an IP exception request.

    Any authenticated user can request an IP exception for themselves.
    The request requires IT administrator approval before it takes effect.
    """
    async with handle_service_errors("Failed to request IP exception"):
        exception = await ip_security_service.request_ip_exception(
            db=db,
            user_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
            ip_address=data.ip_address,
            reason=data.reason,
            requested_duration_days=data.requested_duration_days,
            use_case=data.use_case,
            description=data.description or None,
            requester_ip=get_client_ip(request),
        )

        await log_audit_event(
            db=db,
            event_type="ip_exception_requested",
            event_category="security",
            severity="info",
            event_data={
                "ip_address": data.ip_address,
                "use_case": data.use_case,
                "duration_days": data.requested_duration_days,
            },
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        return exception


# =============================================================================
# User: Get My Exceptions
# =============================================================================


@router.get("/exceptions/me", response_model=list[IPExceptionResponse])
async def get_my_exceptions(
    include_expired: bool = Query(False),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Get the current user's IP exceptions.

    By default returns only active/pending exceptions.
    Set include_expired=true to include expired/rejected/revoked.
    """
    async with handle_service_errors("Failed to get user exceptions"):
        exceptions = await ip_security_service.get_user_exceptions(
            db=db,
            user_id=str(current_user.id),
            include_expired=include_expired,
        )
        return exceptions


# =============================================================================
# IT Admin: Get Pending Requests
# =============================================================================


@router.get("/exceptions/pending", response_model=list[IPExceptionResponse])
async def get_pending_exceptions(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
):
    """
    Get all pending IP exception requests awaiting approval.

    Requires security.manage or settings.manage permission.
    """
    async with handle_service_errors("Failed to get pending exceptions"):
        exceptions = await ip_security_service.get_pending_requests(
            db=db,
            organization_id=str(current_user.organization_id),
            limit=limit,
            offset=offset,
        )
        return await _with_user_names(
            db, str(current_user.organization_id), list(exceptions)
        )


async def _with_user_names(
    db: AsyncSession, organization_id: str, exceptions: list[IPException]
) -> list[IPExceptionResponse]:
    """The exceptions as responses, each naming the member it is for."""
    user_ids = {e.user_id for e in exceptions if e.user_id}
    names: dict[str, str] = {}
    if user_ids:
        rows = await db.execute(
            select(User.id, User.first_name, User.last_name, User.preferred_name).where(
                User.id.in_(user_ids), User.organization_id == organization_id
            )
        )
        names = {
            str(uid): format_display_name(first, last, preferred)
            for uid, first, last, preferred in rows.all()
        }
    return [
        IPExceptionResponse.model_validate(e).model_copy(
            update={"user_name": names.get(str(e.user_id))}
        )
        for e in exceptions
    ]


# =============================================================================
# IT Admin: Get All Exceptions (with filters)
# =============================================================================


@router.get("/exceptions", response_model=IPExceptionListResponse)
async def get_all_exceptions(
    status: IPExceptionApprovalStatus | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
):
    """
    Get all IP exceptions with optional status filter.

    The filter is on the status as it stands now, as the screen shows it: an
    approval whose window has ended is listed under expired, not approved.

    Requires security.manage or settings.manage permission.
    """
    async with handle_service_errors("Failed to get exceptions"):
        query = select(IPException).where(
            IPException.organization_id == str(current_user.organization_id)
        )
        count_query = select(func.count(IPException.id)).where(
            IPException.organization_id == str(current_user.organization_id)
        )

        if status:
            query = query.where(has_effective_status(status))
            count_query = count_query.where(has_effective_status(status))

        query = (
            query.order_by(IPException.created_at.desc(), IPException.id.desc())
            .limit(limit)
            .offset(offset)
        )

        result = await db.execute(query)
        items = list(result.scalars().all())

        count_result = await db.execute(count_query)
        total = count_result.scalar() or 0

        return IPExceptionListResponse(
            items=await _with_user_names(db, str(current_user.organization_id), items),
            total=total,
        )


# =============================================================================
# IT Admin: Approve Exception
# =============================================================================


@router.post("/exceptions/{exception_id}/approve", response_model=IPExceptionResponse)
async def approve_exception(
    exception_id: str,
    data: IPExceptionApprove,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Approve a pending IP exception request.

    Requires security.manage or settings.manage permission.
    """
    async with handle_service_errors("Failed to approve exception"):
        exception = await ip_security_service.approve_exception(
            db=db,
            exception_id=exception_id,
            admin_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
            approved_duration_days=data.approved_duration_days,
            approval_notes=data.approval_notes or None,
            admin_ip=get_client_ip(request),
        )

        await log_audit_event(
            db=db,
            event_type="ip_exception_approved",
            event_category="security",
            severity="warning",
            event_data={
                "exception_id": exception_id,
                "ip_address": exception.ip_address,
                "approved_duration_days": data.approved_duration_days,
            },
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        named = await _with_user_names(
            db, str(current_user.organization_id), [exception]
        )
        return named[0]


# =============================================================================
# IT Admin: Reject Exception
# =============================================================================


@router.post("/exceptions/{exception_id}/reject", response_model=IPExceptionResponse)
async def reject_exception(
    exception_id: str,
    data: IPExceptionReject,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
):
    """
    Reject a pending IP exception request.

    Requires security.manage or settings.manage permission.
    """
    async with handle_service_errors("Failed to reject exception"):
        exception = await ip_security_service.reject_exception(
            db=db,
            exception_id=exception_id,
            admin_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
            rejection_reason=data.rejection_reason,
            admin_ip=get_client_ip(request),
        )

        await log_audit_event(
            db=db,
            event_type="ip_exception_rejected",
            event_category="security",
            severity="info",
            event_data={
                "exception_id": exception_id,
                "rejection_reason": data.rejection_reason,
            },
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        named = await _with_user_names(
            db, str(current_user.organization_id), [exception]
        )
        return named[0]


# =============================================================================
# IT Admin: Revoke Exception
# =============================================================================


@router.post("/exceptions/{exception_id}/revoke", response_model=IPExceptionResponse)
async def revoke_exception(
    exception_id: str,
    data: IPExceptionRevoke,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Revoke an active (approved) IP exception.

    Requires security.manage or settings.manage permission.
    """
    async with handle_service_errors("Failed to revoke exception"):
        exception = await ip_security_service.revoke_exception(
            db=db,
            exception_id=exception_id,
            admin_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
            revoke_reason=data.revoke_reason,
            admin_ip=get_client_ip(request),
        )

        await log_audit_event(
            db=db,
            event_type="ip_exception_revoked",
            event_category="security",
            severity="warning",
            event_data={
                "exception_id": exception_id,
                "revoke_reason": data.revoke_reason,
            },
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        named = await _with_user_names(
            db, str(current_user.organization_id), [exception]
        )
        return named[0]


# =============================================================================
# IT Admin: Get Exception Audit Log
# =============================================================================


@router.get(
    "/exceptions/{exception_id}/audit-log",
    response_model=list[IPExceptionAuditLogResponse],
)
async def get_exception_audit_log(
    exception_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage", "audit.view")
    ),
):
    """
    Get audit trail for a specific IP exception.

    Requires security.manage, settings.manage, or audit.view permission.
    """
    async with handle_service_errors("Failed to get exception audit log"):
        # 404 if the exception doesn't exist in the caller's org, so the UI
        # can tell "not yours / not found" apart from "no history yet" ([]).
        ensure_found(
            await ip_security_service.get_exception_by_id(
                db=db,
                exception_id=exception_id,
                organization_id=str(current_user.organization_id),
            ),
            "IP exception",
        )
        logs = await ip_security_service.get_exception_audit_log(
            db=db,
            exception_id=exception_id,
            organization_id=str(current_user.organization_id),
        )
        return logs


# =============================================================================
# IT Admin: Blocked Access Attempts
# =============================================================================


@router.get("/blocked-attempts", response_model=BlockedAttemptsListResponse)
async def get_blocked_attempts(
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    country_code: str | None = Query(None),
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage", "audit.view")
    ),
):
    """
    Get blocked access attempt logs.

    Requires security.manage, settings.manage, or audit.view permission.
    """
    async with handle_service_errors("Failed to get blocked attempts"):
        query = select(BlockedAccessAttempt)
        count_query = select(func.count(BlockedAccessAttempt.id))

        if country_code:
            query = query.where(
                BlockedAccessAttempt.country_code == country_code.upper()
            )
            count_query = count_query.where(
                BlockedAccessAttempt.country_code == country_code.upper()
            )

        query = (
            query.order_by(
                BlockedAccessAttempt.blocked_at.desc(), BlockedAccessAttempt.id.desc()
            )
            .limit(limit)
            .offset(offset)
        )

        result = await db.execute(query)
        items = list(result.scalars().all())

        count_result = await db.execute(count_query)
        total = count_result.scalar() or 0

        return BlockedAttemptsListResponse(items=items, total=total)


# =============================================================================
# IT Admin: Country Block Rules
# =============================================================================


@router.get("/blocked-countries", response_model=list[CountryBlockRuleResponse])
async def get_blocked_countries(
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
):
    """
    Get all blocked country rules.

    Requires security.manage or settings.manage permission.
    """
    async with handle_service_errors("Failed to get blocked countries"):
        countries = await ip_security_service.get_blocked_countries(db=db)
        stopped = await ip_security_service.blocked_attempts_by_country(
            db, [c.country_code for c in countries]
        )
        responses = []
        for country in countries:
            count, latest = stopped.get(country.country_code, (0, None))
            responses.append(
                CountryBlockRuleResponse.model_validate(country).model_copy(
                    update={"blocked_attempts_count": count, "last_blocked_at": latest}
                )
            )
        return responses


@router.get(
    "/blocked-countries/management", response_model=CountryRuleManagementResponse
)
async def get_country_rule_management(
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
):
    """
    Whether this server lets the blocked-country list be changed at runtime.

    The screen offers Add Country and Unblock only when it does.

    Requires security.manage or settings.manage permission.
    """
    return CountryRuleManagementResponse(
        enabled=settings.GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT
    )


@router.post("/blocked-countries", response_model=CountryBlockRuleResponse)
async def add_blocked_country(
    data: CountryBlockRuleCreate,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Add a country to the blocked list.

    Requires security.manage or settings.manage permission. Because the block
    list is a platform-wide edge control, runtime management must also be
    enabled via GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT.
    """
    _require_country_rule_management()
    async with handle_service_errors("Failed to add blocked country"):
        rule = await ip_security_service.add_blocked_country(
            db=db,
            country_code=data.country_code,
            reason=data.reason,
            admin_id=str(current_user.id),
            country_name=data.country_name or None,
            risk_level=data.risk_level,
        )

        await log_audit_event(
            db=db,
            event_type="country_blocked",
            event_category="security",
            severity="warning",
            event_data={
                "country_code": data.country_code,
                "reason": data.reason,
                "risk_level": data.risk_level,
            },
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        return rule


@router.delete("/blocked-countries/{country_code}")
async def remove_blocked_country(
    country_code: str,
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(
        require_permission("security.manage", "settings.manage")
    ),
    _stepup: User = Depends(require_stepup),
):
    """
    Remove a country from the blocked list.

    Requires security.manage or settings.manage permission. Because the block
    list is a platform-wide edge control, runtime management must also be
    enabled via GEOIP_ALLOW_COUNTRY_RULE_MANAGEMENT.
    """
    _require_country_rule_management()
    async with handle_service_errors("Failed to remove blocked country"):
        result = await db.execute(
            select(CountryBlockRule).where(
                CountryBlockRule.country_code == country_code.upper()
            )
        )
        rule = ensure_found(
            result.scalar_one_or_none(),
            "Country block rule",
        )

        rule.is_blocked = False
        rule.updated_by = str(current_user.id)
        await db.commit()

        # Update GeoIP service (this worker) and notify the others.
        from app.core.geoip import get_geoip_service
        from app.core.geoip_sync import publish_geoip_invalidation

        geoip = get_geoip_service()
        if geoip:
            geoip.remove_blocked_country(country_code.upper())

        await publish_geoip_invalidation()

        await log_audit_event(
            db=db,
            event_type="country_unblocked",
            event_category="security",
            severity="warning",
            event_data={"country_code": country_code.upper()},
            user_id=str(current_user.id),
            ip_address=get_client_ip(request),
        )

        return {"message": f"Country {country_code.upper()} unblocked"}
