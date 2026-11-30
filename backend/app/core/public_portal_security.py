"""
Public Portal Security Utilities

Security middleware and utilities for the public portal API including
API key authentication, rate limiting, and access logging.
"""

from collections import defaultdict
from datetime import datetime, timedelta, timezone

import bcrypt
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import APIKeyHeader
from loguru import logger
from sqlalchemy import and_, func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import joinedload

from app.core.config import settings
from app.core.database import get_db
from app.core.security_middleware import get_client_ip
from app.models.public_portal import PublicPortalAccessLog, PublicPortalAPIKey

# API Key header scheme
api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)

# In-memory rate limit tracking — the FALLBACK store, used only when Redis is
# not connected or a Redis command fails (see _shared_window_hit). Per-process:
# behind N workers its ceiling is N × the limit, which is why it is no longer
# the primary store (PP-6).
# Structure: {api_key_id: {hour_timestamp: request_count}}
rate_limit_cache: dict[str, dict[int, int]] = defaultdict(lambda: defaultdict(int))

# In-memory IP tracking (for secondary limits)
# Structure: {ip_address: {minute_timestamp: request_count}}
ip_rate_limit_cache: dict[str, dict[int, int]] = defaultdict(lambda: defaultdict(int))

# Maximum tracked keys before forced cleanup
_MAX_RATE_LIMIT_KEYS = 5_000
_MAX_IP_RATE_LIMIT_KEYS = 10_000


def hash_api_key(api_key: str) -> str:
    """
    Hash an API key using bcrypt.

    Args:
        api_key: The plaintext API key

    Returns:
        The bcrypt hash of the API key
    """
    salt = bcrypt.gensalt()
    hashed: bytes = bcrypt.hashpw(api_key.encode("utf-8"), salt)
    return hashed.decode("utf-8")


def verify_api_key(api_key: str, key_hash: str) -> bool:
    """
    Verify an API key against its hash.

    Args:
        api_key: The plaintext API key to verify
        key_hash: The stored bcrypt hash

    Returns:
        True if the key matches, False otherwise
    """
    try:
        matches: bool = bcrypt.checkpw(
            api_key.encode("utf-8"), key_hash.encode("utf-8")
        )
        return matches
    except Exception as e:
        logger.error(f"Error verifying API key: {e}")
        return False


_SELECTIVE_PREFIX_LEN = 16  # "logbook_" (8) + 8 key chars ≈ 48 bits — selective
_LEGACY_PREFIX_LEN = 8  # constant "logbook_" stored by keys created before PP-4
# Only refresh a key's last_used_at at most once per this window, so a busy key
# does not force a row write + commit on every single GET (PP-7).
_LAST_USED_THROTTLE_SECONDS = 60


def as_utc(value: datetime) -> datetime:
    """Return ``value`` as an aware UTC datetime, reading a naive one as UTC.

    The portal's ``DateTime(timezone=True)`` columns are DATETIME on MySQL,
    which stores wall time and drops any offset the driver is handed: a value
    has to be UTC *before* it is written, and comes back naive.
    """
    if value.tzinfo is None:
        return value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone.utc)


def _last_used_is_stale(stored: datetime | None, now: datetime) -> bool:
    """True if last_used_at is missing or older than the throttle window.

    ``last_used_at`` is a DateTime column, so this receives a datetime. It
    used to ``fromisoformat`` the value, from when the column was a string;
    a datetime made that raise, the ``except`` answered "stale", and the
    throttle never throttled (PP-7 regression).
    """
    if stored is None:
        return True
    return (now - as_utc(stored)).total_seconds() >= _LAST_USED_THROTTLE_SECONDS


def generate_api_key() -> tuple[str, str]:
    """
    Generate a new API key and its selective lookup prefix.

    The prefix is the first 16 chars ("logbook_" + 8 random key chars) so a
    by-prefix lookup during authentication returns a single candidate instead of
    every key in the system (the old 8-char "logbook_" prefix was non-selective
    and forced a bcrypt verify against every key per request — a CPU-DoS surface).

    Returns:
        Tuple of (full_api_key, key_prefix)
    """
    # Generate a secure random key (32 bytes = 64 hex chars)
    import secrets

    api_key = f"logbook_{secrets.token_urlsafe(32)}"
    key_prefix = api_key[:_SELECTIVE_PREFIX_LEN]
    return api_key, key_prefix


async def get_current_hour_timestamp() -> int:
    """Get the current hour as a Unix timestamp (for rate limiting)."""
    now = datetime.now(timezone.utc)
    hour_start = now.replace(minute=0, second=0, microsecond=0)
    return int(hour_start.timestamp())


async def get_current_minute_timestamp() -> int:
    """Get the current minute as a Unix timestamp (for IP rate limiting)."""
    now = datetime.now(timezone.utc)
    minute_start = now.replace(second=0, microsecond=0)
    return int(minute_start.timestamp())


# Redis keys outlive their bucket by a margin so a request arriving on the
# boundary still finds the counter; the bucket timestamp in the key, not the
# TTL, is what starts a new window.
_HOUR_BUCKET_TTL_SECONDS = 3600 + 300
_MINUTE_BUCKET_TTL_SECONDS = 60 + 60


async def _shared_window_hit(key: str, ttl_seconds: int) -> int | None:
    """Count one request against a fixed-window counter shared by every worker.

    Returns the count *before* this request, or ``None`` when Redis is not
    connected or the command fails, in which case the caller falls back to its
    per-process cache — degraded (ceiling = workers × limit) but still
    protective, the same policy ``public_rate_limit`` applies.

    A fixed window keyed by the clock bucket, rather than the sliding window
    ``app.core.security.is_rate_limited`` keeps, because both callers report a
    count and the per-key limit advertises the clock-hour reset in
    ``X-RateLimit-Reset``; INCR gives the exact shared count and keeps those
    semantics identical to the in-memory fallback. The INCR/EXPIRE pair and
    its TTL self-heal mirror ``daily_cap_exceeded``.

    Refused requests are counted too. That only ever holds a caller over the
    limit for the rest of its window; it never admits one.
    """
    from app.core.cache import cache_manager

    client = cache_manager.redis_client
    if not (cache_manager.is_connected and client):
        return None
    try:
        count = int(await client.incr(key))
        if count == 1:
            await client.expire(key, ttl_seconds)
        elif await client.ttl(key) < 0:
            # A prior INCR whose EXPIRE failed would otherwise count forever.
            await client.expire(key, ttl_seconds)
        return count - 1
    except Exception as exc:
        logger.warning(
            "Public portal shared rate limit unavailable, using per-process "
            "fallback: {}",
            exc,
        )
        return None


async def _access_log_count(
    api_key_id: str, hour_timestamp: int, db: AsyncSession
) -> int:
    """Committed access-log rows for ``api_key_id`` in this clock-hour bucket."""
    hour_start = datetime.fromtimestamp(hour_timestamp, tz=timezone.utc)
    result = await db.execute(
        select(func.count(PublicPortalAccessLog.id)).where(
            and_(
                PublicPortalAccessLog.api_key_id == api_key_id,
                PublicPortalAccessLog.timestamp >= hour_start,
            )
        )
    )
    return result.scalar() or 0


async def check_rate_limit(
    api_key_id: str, rate_limit: int, db: AsyncSession
) -> tuple[bool, int, int]:
    """
    Check if an API key has exceeded its rate limit.

    Args:
        api_key_id: The API key ID
        rate_limit: The rate limit (requests per hour)
        db: Database session

    Returns:
        Tuple of (is_allowed, current_count, limit)

    The count lives in Redis, shared by every worker, so the hourly quota is
    the quota and not workers × quota (PP-6). Without Redis the per-process
    cache below answers, reconciled against the access log near the ceiling.
    """
    hour_timestamp = await get_current_hour_timestamp()

    shared_count = await _shared_window_hit(
        f"public:portal_key:{api_key_id}:{hour_timestamp}", _HOUR_BUCKET_TTL_SECONDS
    )
    if shared_count is not None:
        current_count = shared_count
        if current_count >= rate_limit * 0.9:
            # Same never-lower reconciliation as the fallback below: it only
            # matters if Redis lost the counter mid-hour (a restart or an
            # eviction), and then it keeps the access log's tally binding.
            current_count = max(
                current_count,
                await _access_log_count(api_key_id, hour_timestamp, db),
            )
        return current_count < rate_limit, min(current_count, rate_limit), rate_limit

    # Auto-cleanup when cache grows too large
    if len(rate_limit_cache) > _MAX_RATE_LIMIT_KEYS:
        cleanup_rate_limit_cache()

    # Prune stale hour-buckets for this key to prevent unbounded growth
    if api_key_id in rate_limit_cache:
        stale = [
            ts for ts in rate_limit_cache[api_key_id] if ts < hour_timestamp - 3600
        ]
        for ts in stale:
            del rate_limit_cache[api_key_id][ts]

    # Quick check in memory cache
    current_count = rate_limit_cache[api_key_id][hour_timestamp]

    # If close to limit, verify with database
    if current_count >= rate_limit * 0.9:  # 90% of limit
        # Count requests since the start of *this* clock-hour bucket — the
        # same bucket `current_count`/`X-RateLimit-Reset` use. A rolling
        # "last 60 minutes" window would, right after the clock hour turns
        # over, still include the tail of the previous bucket's traffic and
        # inflate db_count above this bucket's true count. Because the
        # result below can only raise the in-memory tally and never lower
        # it, that inflated value would stick for the rest of the new hour
        # and 429 legitimate requests until the bucket rolls over again.
        db_count = await _access_log_count(api_key_id, hour_timestamp, db)

        # Raise the per-process tally to the cross-process truth, but never
        # lower it. ``public_portal_access_log`` only ever carries requests
        # that COMMITTED: an HTTPException rolls the request's session back,
        # and a 401/429 is raised from ``authenticate_api_key`` before the
        # handler that writes the row runs at all. So ``db_count`` structurally
        # under-counts, and the current request's own row is not committed yet
        # either. Assigning it let a key whose requests keep erroring (a
        # disabled portal answers 503 to every call) reset its hourly tally to
        # the persisted count each time it neared the ceiling, and so never
        # reach it — the per-key hourly quota was bypassable by any caller
        # whose traffic did not persist a log row.
        current_count = max(current_count, db_count)
        rate_limit_cache[api_key_id][hour_timestamp] = current_count

    # Check if limit exceeded
    is_allowed = current_count < rate_limit

    if is_allowed:
        # Increment counter
        rate_limit_cache[api_key_id][hour_timestamp] += 1

    return is_allowed, current_count, rate_limit


async def check_ip_rate_limit(
    ip_address: str, limit: int = 100
) -> tuple[bool, int, int]:
    """
    Check if an IP address has exceeded its rate limit.

    Args:
        ip_address: The IP address
        limit: The rate limit (requests per minute, default 100)

    Returns:
        Tuple of (is_allowed, current_count, limit)

    Shared across workers through Redis (PP-6); the per-process cache below is
    the fallback when Redis is unavailable. Every caller shares one bucket per
    IP, as they did in the per-process cache, so moving the store changes the
    ceiling only — never which requests count against it.
    """
    minute_timestamp = await get_current_minute_timestamp()

    shared_count = await _shared_window_hit(
        f"public:portal_ip:{ip_address}:{minute_timestamp}",
        _MINUTE_BUCKET_TTL_SECONDS,
    )
    if shared_count is not None:
        return shared_count < limit, min(shared_count, limit), limit

    # Auto-cleanup when cache grows too large
    if len(ip_rate_limit_cache) > _MAX_IP_RATE_LIMIT_KEYS:
        cleanup_rate_limit_cache()

    # Prune stale minute-buckets for this IP to prevent unbounded growth
    if ip_address in ip_rate_limit_cache:
        stale = [
            ts for ts in ip_rate_limit_cache[ip_address] if ts < minute_timestamp - 120
        ]
        for ts in stale:
            del ip_rate_limit_cache[ip_address][ts]

    # Check memory cache
    current_count = ip_rate_limit_cache[ip_address][minute_timestamp]

    # Check if limit exceeded
    is_allowed = current_count < limit

    if is_allowed:
        # Increment counter
        ip_rate_limit_cache[ip_address][minute_timestamp] += 1

    return is_allowed, current_count, limit


async def log_access(
    request: Request,
    organization_id: str | None,
    config_id: str | None,
    api_key_id: str | None,
    status_code: int,
    response_time_ms: int | None,
    db: AsyncSession,
    flagged_suspicious: bool = False,
    flag_reason: str | None = None,
):
    """
    Log an access attempt to the public portal.

    Args:
        request: The FastAPI request object
        organization_id: Organization ID, or None for a failed authentication
            that matches no stored key (a platform-level row, PUB-8)
        config_id: Config ID, None exactly when organization_id is
        api_key_id: API key ID (None if invalid/missing)
        status_code: HTTP status code
        response_time_ms: Response time in milliseconds
        db: Database session
        flagged_suspicious: Whether to flag as suspicious
        flag_reason: Reason for flagging
    """
    # Extract request details
    ip_address = get_client_ip(request)
    # Cut to the columns' widths. These are caller-controlled, and an
    # over-long Referer failed the flush under strict sql_mode, turning a
    # valid request into a 500 with no access row written.
    endpoint = str(request.url.path)[:255]
    method = request.method
    user_agent = request.headers.get("user-agent")
    referer = request.headers.get("referer")
    if referer is not None:
        referer = referer[:500]

    # Create access log entry
    access_log = PublicPortalAccessLog(
        organization_id=organization_id,
        config_id=config_id,
        api_key_id=api_key_id,
        ip_address=ip_address,
        endpoint=endpoint,
        method=method,
        status_code=status_code,
        response_time_ms=response_time_ms,
        user_agent=user_agent,
        referer=referer,
        flagged_suspicious=flagged_suspicious,
        flag_reason=flag_reason,
    )

    db.add(access_log)
    await db.flush()

    # Log to application logs if flagged
    if flagged_suspicious:
        logger.warning(
            f"Suspicious activity detected - IP: {ip_address}, "
            f"Endpoint: {endpoint}, Reason: {flag_reason}"
        )


async def detect_anomalies(
    ip_address: str, api_key_id: str | None, db: AsyncSession
) -> tuple[bool, str | None]:
    """
    Detect anomalous behavior patterns.

    Args:
        ip_address: The IP address
        api_key_id: The API key ID (if authenticated)
        db: Database session

    Returns:
        Tuple of (is_suspicious, reason)
    """
    # Both last-minute signals (request volume and distinct-endpoint spread)
    # share the same IP + time window, so fetch them in ONE round-trip rather
    # than two separate COUNT queries per request (this runs on every public
    # request, so query count matters — PP-7).
    one_minute_ago = datetime.now(timezone.utc) - timedelta(minutes=1)
    result = await db.execute(
        select(
            func.count(PublicPortalAccessLog.id),
            func.count(func.distinct(PublicPortalAccessLog.endpoint)),
        ).where(
            and_(
                PublicPortalAccessLog.ip_address == ip_address,
                PublicPortalAccessLog.timestamp >= one_minute_ago,
            )
        )
    )
    requests_last_minute, unique_endpoints = result.one()
    requests_last_minute = requests_last_minute or 0
    unique_endpoints = unique_endpoints or 0

    if requests_last_minute > 60:  # More than 1 request per second
        return True, f"Rapid requests: {requests_last_minute} in last minute"

    # Check for failed authentication attempts (last 5 minutes)
    five_minutes_ago = datetime.now(timezone.utc) - timedelta(minutes=5)
    result = await db.execute(
        select(func.count(PublicPortalAccessLog.id)).where(
            and_(
                PublicPortalAccessLog.ip_address == ip_address,
                PublicPortalAccessLog.status_code == 401,
                PublicPortalAccessLog.timestamp >= five_minutes_ago,
            )
        )
    )
    failed_auth_attempts = result.scalar() or 0

    if failed_auth_attempts > 5:
        return True, f"Multiple failed auth attempts: {failed_auth_attempts}"

    if unique_endpoints > 10:
        return True, f"Scanning behavior: {unique_endpoints} different endpoints"

    return False, None


async def _log_refusal(
    request: Request,
    api_key_obj: PublicPortalAPIKey | None,
    status_code: int,
    reason: str,
    db: AsyncSession,
) -> None:
    """Write one access-log row for a request refused by this dependency.

    Committed rather than flushed, for the reason PUB-8 documents: the caller
    raises immediately after, and ``get_db`` rolls the request transaction
    back on the way out, so a flushed row would be discarded exactly when it
    matters. The only pending write at this point is this row.

    ``api_key_obj`` is None when the presented key matches no stored key (or
    none was presented): the row is then platform-level, with no organization
    or config, which no department's view reads. A key that was found but
    refused (revoked, expired, over its limit) is attributed to its own
    department — it is that department's key being used.

    A 401 also runs the anomaly detector first, so the failed-authentication
    count it reads — which this row now feeds — flags the attempt that crosses
    its threshold, not only a later authenticated request from the same IP.

    Best-effort throughout. An audit write must never replace the answer the
    caller was about to receive — the 401, or the 429 that protects the
    service.
    """
    try:
        flagged, flag_reason = False, reason
        if status_code == status.HTTP_401_UNAUTHORIZED:
            flagged, anomaly = await detect_anomalies(get_client_ip(request), None, db)
            if flagged:
                flag_reason = f"{reason}; {anomaly}"
        await log_access(
            request=request,
            organization_id=(str(api_key_obj.organization_id) if api_key_obj else None),
            config_id=str(api_key_obj.config_id) if api_key_obj else None,
            api_key_id=str(api_key_obj.id) if api_key_obj else None,
            status_code=status_code,
            response_time_ms=None,
            db=db,
            flagged_suspicious=flagged,
            flag_reason=flag_reason,
        )
        await db.commit()
    except Exception as exc:
        logger.warning("Public portal refusal could not be logged: {}", exc)
        try:
            await db.rollback()
        except Exception:
            # The session is already unusable; the warning above is the
            # record. Re-raising here would replace the 429 with a 500.
            pass


async def authenticate_api_key(
    request: Request,
    api_key: str | None = Depends(api_key_header),
    db: AsyncSession = Depends(get_db),
) -> PublicPortalAPIKey:
    """
    Authenticate an API key for public portal access.

    This is a FastAPI dependency that validates the API key,
    checks rate limits, and logs access attempts.

    Args:
        request: The incoming request (for IP rate limiting)
        api_key: The API key from the X-API-Key header
        db: Database session

    Returns:
        The validated PublicPortalAPIKey object

    Raises:
        HTTPException: If authentication fails
    """
    # SEC (PP-4): throttle by client IP BEFORE any expensive work. bcrypt
    # verification is deliberately slow, so running it ahead of the IP limit let
    # an unauthenticated flood of well-formed keys burn CPU per request. The IP
    # limit now gates the DB lookup + bcrypt entirely.
    await validate_ip_rate_limit(request)

    if not api_key:
        await _log_refusal(
            request, None, status.HTTP_401_UNAUTHORIZED, "No API key", db
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="API key required. Include X-API-Key header.",
        )

    # Look up candidates by the selective 16-char prefix (one row for keys issued
    # after PP-4) OR the legacy constant "logbook_" prefix (keys issued before).
    # Iterating + constant-time verifying each avoids the MultipleResultsFound
    # 500 that scalar_one_or_none() raised once a second key existed; the
    # selective prefix keeps that candidate set at one row for modern keys.
    selective_prefix = api_key[:_SELECTIVE_PREFIX_LEN]
    legacy_prefix = api_key[:_LEGACY_PREFIX_LEN] if len(api_key) >= 8 else api_key
    # ``effective_rate_limit`` falls back to ``config.default_rate_limit`` for a
    # key with no override. A lazy load of that relationship is synchronous IO,
    # which an AsyncSession refuses (MissingGreenlet → 500 on every request
    # such a key made), so the config is joined into the same query — no extra
    # round trip on the hot path (PP-7).
    result = await db.execute(
        select(PublicPortalAPIKey)
        .where(PublicPortalAPIKey.key_prefix.in_({selective_prefix, legacy_prefix}))
        .options(joinedload(PublicPortalAPIKey.config))
    )
    api_key_obj: PublicPortalAPIKey | None = None
    for candidate in result.scalars().all():
        if verify_api_key(api_key, candidate.key_hash):
            api_key_obj = candidate
            break

    # Every 401 below is recorded before it is raised (PUB-8): the detector's
    # failed-authentication count reads these rows, and nothing wrote one
    # while an unknown key had no department to be filed under.
    if not api_key_obj:
        await _log_refusal(
            request, None, status.HTTP_401_UNAUTHORIZED, "Invalid API key", db
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid API key"
        )

    # Check if key is active
    if not api_key_obj.is_active:
        await _log_refusal(
            request,
            api_key_obj,
            status.HTTP_401_UNAUTHORIZED,
            "Revoked API key",
            db,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="API key has been revoked"
        )

    # Check if key is expired
    if api_key_obj.is_expired:
        await _log_refusal(
            request,
            api_key_obj,
            status.HTTP_401_UNAUTHORIZED,
            "Expired API key",
            db,
        )
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED, detail="API key has expired"
        )

    # Check rate limit
    rate_limit = api_key_obj.effective_rate_limit
    is_allowed, current_count, limit = await check_rate_limit(
        str(api_key_obj.id), rate_limit, db
    )

    if not is_allowed:
        # Record the refusal before raising it. The handler bodies in
        # portal.py are the only other caller of log_access, and none of them
        # runs when a *dependency* raises — so without this, no 429 was ever
        # written and the admin dashboard's "Rate Limits Hit" tile, and the
        # alert condition that reads it, were structurally stuck at zero.
        #
        # A rate-limited key is one we have just resolved, so the row is
        # attributed to its department (an unknown key's 401 is not — PUB-8).
        await _log_refusal(
            request,
            api_key_obj,
            status.HTTP_429_TOO_MANY_REQUESTS,
            f"Rate limit exceeded: {current_count}/{limit} this hour",
            db,
        )
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Rate limit exceeded. {current_count}/{limit} requests used this hour.",
            headers={
                "X-RateLimit-Limit": str(limit),
                "X-RateLimit-Remaining": "0",
                "X-RateLimit-Reset": str(await get_current_hour_timestamp() + 3600),
            },
        )

    # Update last_used_at, but throttled: writing (and committing) on every GET
    # is write amplification + row contention on a hot key. Only refresh when the
    # stored value is missing or older than the throttle window (PP-7).
    now = datetime.now(timezone.utc)
    needs_commit = False
    if _last_used_is_stale(api_key_obj.last_used_at, now):
        api_key_obj.last_used_at = now
        needs_commit = True

    # Self-heal legacy keys: upgrade the non-selective "logbook_" prefix to the
    # selective 16-char prefix (we have the plaintext here) so subsequent lookups
    # for this key hit a single row instead of scanning every legacy key.
    if (
        len(api_key) >= _SELECTIVE_PREFIX_LEN
        and api_key_obj.key_prefix != selective_prefix
    ):
        api_key_obj.key_prefix = selective_prefix
        needs_commit = True

    if needs_commit:
        await db.commit()

    return api_key_obj


async def validate_ip_rate_limit(request: Request):
    """
    Validate IP-based rate limiting (secondary protection).

    This is a separate layer of protection independent of API keys.

    Args:
        request: The FastAPI request object

    Raises:
        HTTPException: If IP rate limit is exceeded
    """
    # See the note on check_rate_limit: honours the previously-dead
    # RATE_LIMIT_ENABLED switch, which production/staging refuse to disable.
    if not settings.RATE_LIMIT_ENABLED:
        return

    # Must be the real client, not the peer: behind the production proxy every
    # public request would otherwise share one bucket, so a single caller could
    # exhaust the limit for every visitor (the H5 global-lockout shape).
    ip_address = get_client_ip(request)

    is_allowed, current_count, limit = await check_ip_rate_limit(ip_address)

    if not is_allowed:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"IP rate limit exceeded. Max {limit} requests per minute.",
            headers={"X-RateLimit-Limit": str(limit), "X-RateLimit-Remaining": "0"},
        )


def cleanup_rate_limit_cache():
    """
    Clean up old entries from the rate limit cache.

    Called automatically when either cache exceeds its maximum key count.
    Removes stale time-buckets first, then force-evicts the oldest keys
    if the cache is still over the limit.
    """
    current_hour = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    current_hour_ts = int(current_hour.timestamp())
    current_minute = datetime.now(timezone.utc).replace(second=0, microsecond=0)
    current_minute_ts = int(current_minute.timestamp())

    # Clean up hourly cache (keep current and last hour)
    for api_key_id in list(rate_limit_cache.keys()):
        timestamps = list(rate_limit_cache[api_key_id].keys())
        for ts in timestamps:
            if ts < current_hour_ts - 3600:  # Older than 1 hour
                del rate_limit_cache[api_key_id][ts]

        # Remove empty entries
        if not rate_limit_cache[api_key_id]:
            del rate_limit_cache[api_key_id]

    # Force-evict oldest keys if still over limit
    if len(rate_limit_cache) > _MAX_RATE_LIMIT_KEYS:
        # Sort by most recent timestamp (ascending), evict oldest first
        by_recency = sorted(
            rate_limit_cache.keys(),
            key=lambda k: max(rate_limit_cache[k].keys(), default=0),
        )
        to_remove = len(rate_limit_cache) - _MAX_RATE_LIMIT_KEYS
        for key in by_recency[:to_remove]:
            del rate_limit_cache[key]

    # Clean up minute cache (keep current and last minute)
    for ip_address in list(ip_rate_limit_cache.keys()):
        timestamps = list(ip_rate_limit_cache[ip_address].keys())
        for ts in timestamps:
            if ts < current_minute_ts - 120:  # Older than 2 minutes
                del ip_rate_limit_cache[ip_address][ts]

        # Remove empty entries
        if not ip_rate_limit_cache[ip_address]:
            del ip_rate_limit_cache[ip_address]

    # Force-evict oldest IP keys if still over limit
    if len(ip_rate_limit_cache) > _MAX_IP_RATE_LIMIT_KEYS:
        by_recency = sorted(
            ip_rate_limit_cache.keys(),
            key=lambda k: max(ip_rate_limit_cache[k].keys(), default=0),
        )
        to_remove = len(ip_rate_limit_cache) - _MAX_IP_RATE_LIMIT_KEYS
        for key in by_recency[:to_remove]:
            del ip_rate_limit_cache[key]
