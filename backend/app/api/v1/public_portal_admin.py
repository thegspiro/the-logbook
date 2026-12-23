"""
Public Portal Admin API Endpoints

Admin endpoints for configuring and managing the public portal.
Requires authentication and appropriate permissions.
"""

from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from loguru import logger
from sqlalchemy import and_, case, desc, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.api.dependencies import require_permission
from app.core.audit import log_audit_event
from app.core.database import get_db
from app.core.public_portal_fields import PUBLIC_PORTAL_FIELDS
from app.core.public_portal_security import as_utc, generate_api_key, hash_api_key
from app.core.security_middleware import get_client_ip
from app.models.public_portal import (
    PublicPortalAccessLog,
    PublicPortalAPIKey,
    PublicPortalConfig,
    PublicPortalDataWhitelist,
)
from app.models.user import User
from app.schemas.public_portal import (
    PublicPortalAccessLogResponse,
    PublicPortalAPIKeyCreate,
    PublicPortalAPIKeyCreatedResponse,
    PublicPortalAPIKeyResponse,
    PublicPortalAPIKeyUpdate,
    PublicPortalConfigCreate,
    PublicPortalConfigResponse,
    PublicPortalConfigUpdate,
    PublicPortalDataWhitelistBulkUpdate,
    PublicPortalDataWhitelistCreate,
    PublicPortalDataWhitelistResponse,
    PublicPortalDataWhitelistUpdate,
    PublicPortalUsageStats,
)
from app.utils.org_locks import FIRST_USE_DEFAULTS, lock_organization_scope
from app.utils.sql_search import LIKE_ESCAPE_CHAR, like_pattern

router = APIRouter(prefix="/public-portal", tags=["public-portal-admin"])


def _api_key_audit_data(api_key: PublicPortalAPIKey) -> dict[str, Any]:
    """What an audit entry records about a key: never the key or its hash.

    The stored prefix is the identifier an admin sees on the keys screen; the
    plaintext is shown once at creation and the hash is a credential check,
    so neither belongs in a log anyone with audit access can read.
    """
    return {
        "key_id": str(api_key.id),
        "key_prefix": api_key.key_prefix,
        "name": api_key.name,
    }


async def _audit_published(
    db: AsyncSession,
    request: Request,
    user: User,
    event_type: str,
    changes: dict[str, Any],
) -> None:
    """Record a change to what the portal publishes, in the caller's transaction.

    A save that changed nothing is not recorded.
    """
    if not changes:
        return
    await log_audit_event(
        db,
        event_type,
        "security",
        "warning",
        {"changes": changes},
        user_id=str(user.id),
        organization_id=str(user.organization_id),
        ip_address=get_client_ip(request),
    )


def _field_key(entry: PublicPortalDataWhitelist) -> str:
    return f"{entry.data_category}.{entry.field_name}"


def _apply_config(config: PublicPortalConfig, values: dict[str, Any]) -> dict[str, Any]:
    """Write *values* onto *config*; the old and new value of each that differed."""
    changes: dict[str, Any] = {}
    for name, new in values.items():
        old = getattr(config, name)
        if old != new:
            changes[name] = {"old": old, "new": new}
            setattr(config, name, new)
    config.updated_at = datetime.now(timezone.utc)
    return changes


# ============================================================================
# Configuration Endpoints
# ============================================================================


async def _portal_config(
    db: AsyncSession, organization_id: str, *, lock: bool = False
) -> PublicPortalConfig | None:
    query = select(PublicPortalConfig).where(
        PublicPortalConfig.organization_id == organization_id
    )
    if lock:
        query = query.with_for_update()
    config: PublicPortalConfig | None = (await db.execute(query)).scalar_one_or_none()
    return config


async def _portal_config_for_creation(
    db: AsyncSession, organization_id: str
) -> PublicPortalConfig | None:
    """The configuration, or None once this request alone may create it.

    A department has one configuration, enforced by a unique key, so two first
    requests that both found none answered the second with a 500. None is
    returned holding the department's lock, which the caller's commit releases.
    """
    config = await _portal_config(db, organization_id)
    if config is None:
        await lock_organization_scope(db, organization_id, FIRST_USE_DEFAULTS)
        config = await _portal_config(db, organization_id, lock=True)
    return config


@router.get("/config", response_model=PublicPortalConfigResponse)
async def get_portal_config(
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Get public portal configuration for the organization.

    Returns the current configuration or creates a default one if none exists.

    **Requires permission: settings.manage**
    """
    config = await _portal_config_for_creation(db, str(current_user.organization_id))

    if not config:
        # Create default config
        config = PublicPortalConfig(
            organization_id=str(current_user.organization_id),
            enabled=False,
            allowed_origins=[],
            default_rate_limit=1000,
            cache_ttl_seconds=300,
            settings={},
        )
        db.add(config)
        await db.commit()
        await db.refresh(config)

    return config


@router.post("/config", response_model=PublicPortalConfigResponse)
async def create_portal_config(
    config_data: PublicPortalConfigCreate,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Create or update public portal configuration.

    This endpoint enables the public portal and sets its configuration.

    **Requires permission: settings.manage**
    """
    existing_config = await _portal_config_for_creation(
        db, str(current_user.organization_id)
    )

    if existing_config:
        # Update existing config
        changes = _apply_config(existing_config, config_data.model_dump())
        await _audit_published(
            db, request, current_user, "public_portal.config_updated", changes
        )

        await db.commit()
        await db.refresh(existing_config)
        return existing_config

    # Create new config
    config = PublicPortalConfig(
        organization_id=str(current_user.organization_id),
        enabled=config_data.enabled,
        allowed_origins=config_data.allowed_origins,
        default_rate_limit=config_data.default_rate_limit,
        cache_ttl_seconds=config_data.cache_ttl_seconds,
        settings=config_data.settings,
    )

    db.add(config)
    await db.flush()
    await _audit_published(
        db,
        request,
        current_user,
        "public_portal.config_created",
        {name: {"old": None, "new": v} for name, v in config_data.model_dump().items()},
    )
    await db.commit()
    await db.refresh(config)

    logger.info(
        f"Public portal config created for organization {current_user.organization_id}"
    )
    return config


@router.patch("/config", response_model=PublicPortalConfigResponse)
async def update_portal_config(
    config_update: PublicPortalConfigUpdate,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Update public portal configuration.

    Only updates fields that are provided (partial update).

    **Requires permission: settings.manage**
    """
    result = await db.execute(
        select(PublicPortalConfig).where(
            PublicPortalConfig.organization_id == str(current_user.organization_id)
        )
    )
    config = result.scalar_one_or_none()

    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Public portal not configured. Create it first.",
        )

    # Update only provided fields
    changes = _apply_config(
        config, {k: v for k, v in config_update.model_dump().items() if v is not None}
    )
    await _audit_published(
        db, request, current_user, "public_portal.config_updated", changes
    )

    await db.commit()
    await db.refresh(config)

    logger.info(
        f"Public portal config updated for organization {current_user.organization_id}"
    )
    return config


# ============================================================================
# API Key Management Endpoints
# ============================================================================


@router.get("/api-keys", response_model=list[PublicPortalAPIKeyResponse])
async def list_api_keys(
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
    include_inactive: bool = Query(False, description="Include revoked keys"),
):
    """
    List all API keys for the organization.

    Does not return the actual API key values (only prefixes).

    **Requires permission: settings.manage**
    """
    query = select(PublicPortalAPIKey).where(
        PublicPortalAPIKey.organization_id == str(current_user.organization_id)
    )

    if not include_inactive:
        query = query.where(PublicPortalAPIKey.is_active.is_(True))

    query = query.order_by(desc(PublicPortalAPIKey.created_at)).options(
        joinedload(PublicPortalAPIKey.config)
    )

    result = await db.execute(query)
    api_keys = result.scalars().all()

    return api_keys


@router.post("/api-keys", response_model=PublicPortalAPIKeyCreatedResponse)
async def create_api_key(
    key_data: PublicPortalAPIKeyCreate,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Create a new API key for public portal access.

    The full API key is returned only once - save it securely!

    **Requires permission: settings.manage**
    """
    # Get portal config
    result = await db.execute(
        select(PublicPortalConfig).where(
            PublicPortalConfig.organization_id == str(current_user.organization_id)
        )
    )
    config = result.scalar_one_or_none()

    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Public portal not configured. Configure it first.",
        )

    # Generate API key
    api_key, key_prefix = generate_api_key()
    key_hash = hash_api_key(api_key)

    # Create API key record
    api_key_obj = PublicPortalAPIKey(
        organization_id=str(current_user.organization_id),
        config_id=str(config.id),
        key_hash=key_hash,
        key_prefix=key_prefix,
        name=key_data.name,
        rate_limit_override=key_data.rate_limit_override,
        expires_at=as_utc(key_data.expires_at) if key_data.expires_at else None,
        is_active=True,
        created_by=str(current_user.id),
    )

    db.add(api_key_obj)
    await db.flush()
    await log_audit_event(
        db,
        "public_portal.api_key_created",
        "security",
        "warning",
        {
            **_api_key_audit_data(api_key_obj),
            "rate_limit_override": api_key_obj.rate_limit_override,
            "expires_at": (
                api_key_obj.expires_at.isoformat() if api_key_obj.expires_at else None
            ),
        },
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        ip_address=get_client_ip(request),
    )
    await db.commit()
    await db.refresh(api_key_obj)

    logger.info(
        f"API key created: {key_prefix} for organization {current_user.organization_id}"
    )

    # Return full key (only time it will be shown)
    return PublicPortalAPIKeyCreatedResponse(
        id=api_key_obj.id,
        api_key=api_key,
        key_prefix=key_prefix,
        name=api_key_obj.name,
        rate_limit_override=api_key_obj.rate_limit_override,
        expires_at=api_key_obj.expires_at,
        is_active=api_key_obj.is_active,
        created_at=api_key_obj.created_at,
    )


@router.patch("/api-keys/{key_id}", response_model=PublicPortalAPIKeyResponse)
async def update_api_key(
    key_id: str,
    key_update: PublicPortalAPIKeyUpdate,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Update an API key's settings.

    Can update name, rate limit, expiration, or revoke the key. A revoked key
    cannot be re-activated.

    **Requires permission: settings.manage**
    """
    result = await db.execute(
        select(PublicPortalAPIKey)
        .where(
            and_(
                PublicPortalAPIKey.id == key_id,
                PublicPortalAPIKey.organization_id == str(current_user.organization_id),
            )
        )
        .options(joinedload(PublicPortalAPIKey.config))
    )
    api_key = result.scalar_one_or_none()

    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="API key not found"
        )

    # The model has no separate "disabled" state: is_active=False is what the
    # DELETE endpoint writes, and the keys screen tells the admin a revocation
    # cannot be undone. Turning a key back on would restore access for a
    # credential that may have been revoked because it leaked.
    if key_update.is_active and not api_key.is_active:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A revoked API key cannot be re-activated. Create a new key instead.",
        )

    was_active = api_key.is_active
    changes: dict[str, Any] = {}
    if key_update.name is not None and key_update.name != api_key.name:
        changes["name"] = {"old": api_key.name, "new": key_update.name}
        api_key.name = key_update.name
    # An explicit null clears these two: back to the department's default rate
    # limit, and back to never expiring. An omitted field is left alone.
    if "rate_limit_override" in key_update.model_fields_set:
        if key_update.rate_limit_override != api_key.rate_limit_override:
            changes["rate_limit_override"] = {
                "old": api_key.rate_limit_override,
                "new": key_update.rate_limit_override,
            }
        api_key.rate_limit_override = key_update.rate_limit_override
    if "expires_at" in key_update.model_fields_set:
        new_expiry = as_utc(key_update.expires_at) if key_update.expires_at else None
        old_expiry = api_key.expires_at
        changes["expires_at"] = {
            "old": as_utc(old_expiry).isoformat() if old_expiry else None,
            "new": new_expiry.isoformat() if new_expiry else None,
        }
        api_key.expires_at = new_expiry
    revoked = was_active and key_update.is_active is False
    if revoked:
        api_key.is_active = False
        changes["is_active"] = {"old": True, "new": False}
        logger.info(f"API key revoked: {api_key.key_prefix}")

    if changes:
        await log_audit_event(
            db,
            (
                "public_portal.api_key_revoked"
                if revoked
                else "public_portal.api_key_updated"
            ),
            "security",
            "warning",
            {**_api_key_audit_data(api_key), "changes": changes},
            user_id=str(current_user.id),
            organization_id=str(current_user.organization_id),
            ip_address=get_client_ip(request),
        )

    await db.commit()
    await db.refresh(api_key)

    return api_key


@router.delete("/api-keys/{key_id}")
async def revoke_api_key(
    key_id: str,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Revoke (deactivate) an API key.

    The key is not deleted but marked as inactive.

    **Requires permission: settings.manage**
    """
    result = await db.execute(
        select(PublicPortalAPIKey).where(
            and_(
                PublicPortalAPIKey.id == key_id,
                PublicPortalAPIKey.organization_id == str(current_user.organization_id),
            )
        )
    )
    api_key = result.scalar_one_or_none()

    if not api_key:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="API key not found"
        )

    was_active = api_key.is_active
    api_key.is_active = False
    await log_audit_event(
        db,
        "public_portal.api_key_revoked",
        "security",
        "warning",
        {**_api_key_audit_data(api_key), "was_active": was_active},
        user_id=str(current_user.id),
        organization_id=str(current_user.organization_id),
        ip_address=get_client_ip(request),
    )
    await db.commit()

    logger.info(f"API key revoked: {api_key.key_prefix}")

    return {"message": "API key revoked successfully", "key_prefix": api_key.key_prefix}


# ============================================================================
# Access Log Endpoints
# ============================================================================


@router.get("/access-logs", response_model=list[PublicPortalAccessLogResponse])
async def get_access_logs(
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
    api_key_id: str | None = Query(None),
    ip_address: str | None = Query(None),
    endpoint: str | None = Query(None),
    status_code: int | None = Query(None),
    flagged_suspicious: bool | None = Query(None),
    start_date: datetime | None = Query(None),
    end_date: datetime | None = Query(None),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
):
    """
    Get access logs for the public portal.

    Supports filtering by various criteria.

    **Requires permission: settings.manage**
    """
    query = select(PublicPortalAccessLog).where(
        PublicPortalAccessLog.organization_id == str(current_user.organization_id)
    )

    # Apply filters
    if api_key_id:
        query = query.where(PublicPortalAccessLog.api_key_id == api_key_id)
    if ip_address:
        query = query.where(PublicPortalAccessLog.ip_address == ip_address)
    if endpoint:
        # `.contains()` builds a LIKE with the term dropped in raw: an admin
        # filtering the access log for "%" matched every row and turned the
        # paginated read into a full scan. Escaped and given an ESCAPE clause
        # like every other search in the app (CLAUDE.md pitfall #25).
        query = query.where(
            PublicPortalAccessLog.endpoint.like(
                like_pattern(endpoint), escape=LIKE_ESCAPE_CHAR
            )
        )
    if status_code:
        query = query.where(PublicPortalAccessLog.status_code == status_code)
    if flagged_suspicious is not None:
        query = query.where(
            PublicPortalAccessLog.flagged_suspicious == flagged_suspicious
        )
    if start_date:
        query = query.where(PublicPortalAccessLog.timestamp >= as_utc(start_date))
    if end_date:
        query = query.where(PublicPortalAccessLog.timestamp <= as_utc(end_date))

    # Order by most recent first
    query = query.order_by(
        desc(PublicPortalAccessLog.timestamp), desc(PublicPortalAccessLog.id)
    )

    # Pagination
    query = query.limit(limit).offset(offset)

    result = await db.execute(query)
    logs = result.scalars().all()

    return logs


def _count_if(condition) -> Any:
    """SUM(CASE WHEN ... THEN 1 ELSE 0 END), as a portable conditional count."""
    return func.sum(case((condition, 1), else_=0))


def _as_int(value: Any) -> int:
    """SUM() answers Decimal, and None over an empty table."""
    return int(value or 0)


@router.get("/usage-stats", response_model=PublicPortalUsageStats)
async def get_usage_stats(
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Get usage statistics for the public portal.

    Returns aggregated statistics about API usage.

    Every count over the access log is conditional aggregation in **one** pass
    rather than a query per figure: this answers twice as many numbers as the
    version that preceded it (which computed eight and left the dashboard's
    thirteen rolling-window fields to be invented by the frontend) while
    making four round trips instead of eight.

    Cut-offs are passed as datetimes, not ``.isoformat()`` strings. Both work
    — MySQL coerces the string — but only one of them says so without relying
    on the coercion.

    **Requires permission: settings.manage**
    """
    org_id = str(current_user.organization_id)
    now = datetime.now(timezone.utc)

    today_start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    week_start = today_start - timedelta(days=today_start.weekday())
    month_start = today_start.replace(day=1)
    last_24h = now - timedelta(hours=24)
    last_7d = now - timedelta(days=7)
    last_30d = now - timedelta(days=30)

    mine = PublicPortalAccessLog.organization_id == org_id
    recent = PublicPortalAccessLog.timestamp >= last_24h
    status_code = PublicPortalAccessLog.status_code

    totals = (
        await db.execute(
            select(
                func.count(PublicPortalAccessLog.id),
                _count_if(PublicPortalAccessLog.timestamp >= today_start),
                _count_if(PublicPortalAccessLog.timestamp >= week_start),
                _count_if(PublicPortalAccessLog.timestamp >= month_start),
                _count_if(recent),
                _count_if(PublicPortalAccessLog.timestamp >= last_7d),
                _count_if(PublicPortalAccessLog.timestamp >= last_30d),
                func.count(func.distinct(PublicPortalAccessLog.ip_address)),
                func.count(
                    func.distinct(case((recent, PublicPortalAccessLog.ip_address)))
                ),
                func.avg(PublicPortalAccessLog.response_time_ms),
                _count_if(PublicPortalAccessLog.flagged_suspicious.is_(True)),
                _count_if(
                    and_(recent, PublicPortalAccessLog.flagged_suspicious.is_(True))
                ),
                # The rate limiter answers 429 from authenticate_api_key, which
                # logs the refusal itself — see the comment there for why the
                # handler body cannot.
                _count_if(and_(recent, status_code == 429)),
                _count_if(and_(recent, status_code >= 200, status_code < 300)),
                _count_if(and_(recent, status_code >= 400, status_code < 500)),
                _count_if(and_(recent, status_code >= 500)),
            ).where(mine)
        )
    ).one()

    (
        total_requests,
        requests_today,
        requests_this_week,
        requests_this_month,
        requests_24h,
        requests_7d,
        requests_30d,
        unique_ips,
        unique_ips_24h,
        avg_response_time,
        flagged_requests,
        flagged_24h,
        rate_limit_hits_24h,
        status_2xx_24h,
        status_4xx_24h,
        status_5xx_24h,
    ) = totals

    total_requests = _as_int(total_requests)
    requests_24h = _as_int(requests_24h)
    status_4xx_24h = _as_int(status_4xx_24h)
    status_5xx_24h = _as_int(status_5xx_24h)

    # A denominator of nothing is not a clean bill of health (CLAUDE.md #29):
    # report "not measurable" and let the screen say so, rather than a
    # reassuring 0.00% that is indistinguishable from a quiet, healthy day.
    error_rate = (
        ((status_4xx_24h + status_5xx_24h) / requests_24h) * 100
        if requests_24h
        else None
    )

    # Top endpoints (last 7 days)
    result = await db.execute(
        select(
            PublicPortalAccessLog.endpoint,
            func.count(PublicPortalAccessLog.id).label("count"),
        )
        .where(and_(mine, PublicPortalAccessLog.timestamp >= last_7d))
        .group_by(PublicPortalAccessLog.endpoint)
        .order_by(desc("count"))
        .limit(10)
    )
    top_endpoints = [{"endpoint": row[0], "count": row[1]} for row in result.all()]

    # Requests by status code (all time)
    result = await db.execute(
        select(status_code, func.count(PublicPortalAccessLog.id).label("count"))
        .where(mine)
        .group_by(status_code)
    )
    requests_by_status = {row[0]: row[1] for row in result.all()}

    # Active API keys: enabled, and not past an expiry it may not have.
    result = await db.execute(
        select(func.count(PublicPortalAPIKey.id)).where(
            and_(
                PublicPortalAPIKey.organization_id == org_id,
                PublicPortalAPIKey.is_active.is_(True),
                or_(
                    PublicPortalAPIKey.expires_at.is_(None),
                    PublicPortalAPIKey.expires_at > now,
                ),
            )
        )
    )
    active_api_keys = result.scalar() or 0

    return PublicPortalUsageStats(
        total_requests=total_requests,
        requests_today=_as_int(requests_today),
        requests_this_week=_as_int(requests_this_week),
        requests_this_month=_as_int(requests_this_month),
        unique_ips=_as_int(unique_ips),
        average_response_time_ms=float(avg_response_time or 0.0),
        top_endpoints=top_endpoints,
        requests_by_status=requests_by_status,
        flagged_requests=_as_int(flagged_requests),
        total_requests_24h=requests_24h,
        total_requests_7d=_as_int(requests_7d),
        total_requests_30d=_as_int(requests_30d),
        unique_ips_24h=_as_int(unique_ips_24h),
        active_api_keys=active_api_keys,
        rate_limit_hits_24h=_as_int(rate_limit_hits_24h),
        flagged_suspicious_24h=_as_int(flagged_24h),
        status_2xx_24h=_as_int(status_2xx_24h),
        status_4xx_24h=status_4xx_24h,
        status_5xx_24h=status_5xx_24h,
        error_rate_percentage=error_rate,
    )


# ============================================================================
# Data Whitelist Endpoints
# ============================================================================


async def _ensure_catalogue_rows(db: AsyncSession, organization_id: str) -> None:
    """Give every catalogue field a row for this organization, disabled.

    Nothing seeded this table, so the Data Exposure Control screen listed
    nothing on a fresh installation and an administrator had no way to reach
    the fields the public API can actually serve. Filling it on read keeps
    that self-healing: a release that adds a field to the catalogue needs no
    migration, and an organization created by any route — onboarding, a
    template clone, a manual insert — gets the same list the day it opens the
    screen. ``GET /config`` above already creates its row the same way.

    **This cannot change what the public API exposes.** Every row is created
    disabled, and ``filter_data_by_whitelist`` treats a disabled row and an
    absent one identically, so an organization's published surface before and
    after this runs is the same. An existing row is never touched, so a field
    an administrator has enabled stays enabled.
    """
    config = await _portal_config(db, organization_id)
    if not config:
        # config_id is NOT NULL. The screen's own config tab creates the
        # configuration; until it exists there is nothing to attach rows to.
        return

    present_query = select(
        PublicPortalDataWhitelist.data_category,
        PublicPortalDataWhitelist.field_name,
    ).where(PublicPortalDataWhitelist.organization_id == organization_id)
    present = {(row[0], row[1]) for row in (await db.execute(present_query)).all()}
    if all((field.category, field.name) in present for field in PUBLIC_PORTAL_FIELDS):
        return

    # Two administrators opening the screen at once both find the same rows
    # missing. The second waits here and finds them created.
    await lock_organization_scope(db, organization_id, FIRST_USE_DEFAULTS)
    present = {
        (row[0], row[1])
        for row in (await db.execute(present_query.with_for_update())).all()
    }

    for field in PUBLIC_PORTAL_FIELDS:
        if (field.category, field.name) in present:
            continue
        db.add(
            PublicPortalDataWhitelist(
                organization_id=organization_id,
                config_id=str(config.id),
                data_category=field.category,
                field_name=field.name,
                is_enabled=False,
            )
        )

    # Also when nothing was missing after the wait: the read that follows would
    # otherwise answer from the snapshot taken before the rows existed.
    await db.commit()


@router.get("/whitelist", response_model=list[PublicPortalDataWhitelistResponse])
async def get_data_whitelist(
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
    category: str | None = Query(None, description="Filter by category"),
):
    """
    Get the data whitelist configuration.

    Shows which data fields are enabled for public access.

    **Requires permission: settings.manage**
    """
    await _ensure_catalogue_rows(db, str(current_user.organization_id))

    query = select(PublicPortalDataWhitelist).where(
        PublicPortalDataWhitelist.organization_id == str(current_user.organization_id)
    )

    if category:
        query = query.where(PublicPortalDataWhitelist.data_category == category)

    query = query.order_by(
        PublicPortalDataWhitelist.data_category, PublicPortalDataWhitelist.field_name
    )

    result = await db.execute(query)
    whitelist_entries = result.scalars().all()

    return [
        PublicPortalDataWhitelistResponse.from_entry(entry)
        for entry in whitelist_entries
    ]


@router.post("/whitelist", response_model=PublicPortalDataWhitelistResponse)
async def create_whitelist_entry(
    entry_data: PublicPortalDataWhitelistCreate,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Add a new field to the data whitelist.

    Controls what data can be exposed through the public API.

    **Requires permission: settings.manage**
    """
    # Get config
    result = await db.execute(
        select(PublicPortalConfig).where(
            PublicPortalConfig.organization_id == str(current_user.organization_id)
        )
    )
    config = result.scalar_one_or_none()

    if not config:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Public portal not configured"
        )

    # Check if entry already exists
    result = await db.execute(
        select(PublicPortalDataWhitelist).where(
            and_(
                PublicPortalDataWhitelist.organization_id
                == str(current_user.organization_id),
                PublicPortalDataWhitelist.data_category == entry_data.data_category,
                PublicPortalDataWhitelist.field_name == entry_data.field_name,
            )
        )
    )
    existing_entry = result.scalar_one_or_none()

    if existing_entry:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Whitelist entry already exists",
        )

    # Create whitelist entry
    whitelist_entry = PublicPortalDataWhitelist(
        organization_id=str(current_user.organization_id),
        config_id=str(config.id),
        data_category=entry_data.data_category,
        field_name=entry_data.field_name,
        is_enabled=entry_data.is_enabled,
    )

    db.add(whitelist_entry)
    await db.flush()
    await _audit_published(
        db,
        request,
        current_user,
        "public_portal.fields_updated",
        {_field_key(whitelist_entry): True} if whitelist_entry.is_enabled else {},
    )
    await db.commit()
    await db.refresh(whitelist_entry)

    return PublicPortalDataWhitelistResponse.from_entry(whitelist_entry)


@router.patch(
    "/whitelist/{whitelist_id}", response_model=PublicPortalDataWhitelistResponse
)
async def update_whitelist_entry(
    whitelist_id: str,
    entry_update: PublicPortalDataWhitelistUpdate,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Update a whitelist entry (enable/disable a field).

    **Requires permission: settings.manage**
    """
    result = await db.execute(
        select(PublicPortalDataWhitelist).where(
            and_(
                PublicPortalDataWhitelist.id == whitelist_id,
                PublicPortalDataWhitelist.organization_id
                == str(current_user.organization_id),
            )
        )
    )
    whitelist_entry = result.scalar_one_or_none()

    if not whitelist_entry:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Whitelist entry not found"
        )

    if whitelist_entry.is_enabled != entry_update.is_enabled:
        await _audit_published(
            db,
            request,
            current_user,
            "public_portal.fields_updated",
            {_field_key(whitelist_entry): entry_update.is_enabled},
        )
    whitelist_entry.is_enabled = entry_update.is_enabled
    whitelist_entry.updated_at = datetime.now(timezone.utc)

    await db.commit()
    await db.refresh(whitelist_entry)

    return PublicPortalDataWhitelistResponse.from_entry(whitelist_entry)


@router.post("/whitelist/bulk-update")
async def bulk_update_whitelist(
    bulk_update: PublicPortalDataWhitelistBulkUpdate,
    request: Request,
    current_user: User = Depends(require_permission("settings.manage")),
    db: AsyncSession = Depends(get_db),
):
    """
    Bulk update whitelist entries.

    Allows enabling/disabling multiple fields at once.

    **Requires permission: settings.manage**
    """
    updated_count = 0
    changes: dict[str, Any] = {}

    for update_item in bulk_update.updates:
        category = update_item.get("category")
        field = update_item.get("field")
        enabled = update_item.get("enabled")

        # `updates` is free-form JSON, so `enabled` can be any value. Only a real
        # boolean is written to the boolean column; anything else is skipped like
        # a missing key, instead of storing whatever string or number came in.
        if not (category and field and isinstance(enabled, bool)):
            continue

        # Find and update entry
        result = await db.execute(
            select(PublicPortalDataWhitelist).where(
                and_(
                    PublicPortalDataWhitelist.organization_id
                    == str(current_user.organization_id),
                    PublicPortalDataWhitelist.data_category == category,
                    PublicPortalDataWhitelist.field_name == field,
                )
            )
        )
        entry = result.scalar_one_or_none()

        if entry:
            if entry.is_enabled != enabled:
                changes[_field_key(entry)] = enabled
            entry.is_enabled = enabled
            entry.updated_at = datetime.now(timezone.utc)
            updated_count += 1

    await _audit_published(
        db, request, current_user, "public_portal.fields_updated", changes
    )
    await db.commit()

    return {
        "message": f"Updated {updated_count} {'field' if updated_count == 1 else 'fields'}",
        "updated_count": updated_count,
    }
