"""
Security Middleware and Utilities for FastAPI

Implements rate limiting, CSRF protection, security headers,
input sanitization, and other security features.
"""

import hashlib
import html
import math
import re
import secrets
import time
from collections import OrderedDict
from dataclasses import dataclass, field
from datetime import datetime, timezone

from fastapi import Depends, HTTPException, Request, status
from loguru import logger

# BaseHTTPMiddleware intentionally NOT imported — all middleware in this
# module uses the pure ASGI pattern to avoid stripping Set-Cookie headers.
from starlette.requests import HTTPConnection
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.core.config import settings
from app.core.error_codes import CodedHTTPException, ErrorCode
from app.utils.constant_time import text_equals

# ============================================
# Rate Limiting
# ============================================


@dataclass
class _KeyState:
    """All state RateLimiter tracks for one key.

    A key's request history, its own window, and its lockout status live in
    one record, not split across independently-capped, independently-evicted
    structures — eviction can never remove one piece of a key's state while
    leaving another piece behind, in any combination. A key either has a
    _KeyState, in which case all three travel together, or it has no record
    at all. See docs/security-review/CI3-33-core-infra.md for the review
    history that led to this shape.
    """

    request_times: list[float] = field(default_factory=list)
    window_seconds: int = 60
    lockout_until: float | None = None


class RateLimiter:
    """
    In-memory rate limiter for API endpoints

    In production, use Redis for distributed rate limiting.

    Includes periodic eviction of stale entries to prevent unbounded
    memory growth under sustained traffic.
    """

    # Maximum number of distinct keys tracked before forced eviction.
    _MAX_KEYS = 10_000

    # Independent cap on the number of ACTIVE lockouts, enforced at
    # *insertion* time (see is_rate_limited), never by evicting an existing
    # one: an active lockout is a security decision already made, and
    # evicting one early — by size, by soonest-expiry, or any other
    # selection — lets a locked-out attacker back in ahead of schedule.
    # Once saturated, a new lockout simply isn't persisted; the request is
    # still rejected on the count-based check regardless.
    _MAX_LOCKOUTS = 10_000

    # Lockouts one group (an address, for the per-account sign-in key) may
    # hold at once (CI2-6, owner decision 2026-12-15). Without it one address
    # could hold about 150 by typing a new username each time, and some 67
    # addresses filled _MAX_LOCKOUTS, which then refused every new sign-in.
    # Ten covers the members mistyping at one station.
    _MAX_LOCKOUTS_PER_GROUP = 10

    # Minimum interval between full periodic sweeps (seconds).
    _EVICTION_INTERVAL = 60

    # Minimum interval between recomputing the exact active-lockout count
    # (seconds) — independent of, and much shorter than, _EVICTION_INTERVAL.
    # Bounds the cost of an accurate "is the table really full" answer to at
    # most one O(len(self._keys)) scan per second, regardless of how many
    # times a caller asks in that window — one over-limit key retrying
    # repeatedly, or many different first-time violators arriving together,
    # cost the same fixed per-second rate either way. self._active_lockout_
    # count can only ever be a stale OVER-estimate between refreshes (see its
    # own comment in __init__), so gating a refresh on "only when the cached
    # count already reads at/over capacity" cannot let an over-cap insertion
    # slip through.
    _LOCKOUT_VERIFY_INTERVAL = 1.0

    # Maximum number of distinct rate-limit scopes tracked in
    # self._saturation_reject_until. Scope prefixes are a fixed, finite set
    # of string literals at today's call sites (see _scope_of), but the
    # public interface (check_rate_limit(scope), public_rate_limit(key))
    # does not itself enforce that, so this cap and _sweep's eviction of it
    # are defense in depth against a future dynamic-scope caller, not a
    # bound this file's current callers can reach.
    _MAX_SATURATION_SCOPES = 1_000

    def __init__(self):
        self._keys: dict[str, _KeyState] = {}
        # Lockouts held per caller-named group (one address), each with its
        # expiry. Only a persisted lockout is entered here, so this never
        # holds more than the lockout table does, plus what has expired since
        # the last sweep.
        self._group_lockouts: dict[str, dict[str, float]] = {}
        self._last_eviction: float = 0.0
        # Cached count of records whose lockout_until is set and unexpired.
        # Incremented immediately on every successful insertion (so a burst
        # of distinct violators within one _LOCKOUT_VERIFY_INTERVAL window
        # still sees each other's inserts and the cap stays effectively
        # exact); corrected to an exact value only by _sweep and
        # _refresh_active_lockout_count. Between those corrections it can
        # only be an OVER-estimate (an expired-but-not-yet-rediscovered
        # lockout still counts against capacity) — the safe direction: it
        # can cause an unnecessary saturation-fallback determination for up
        # to _LOCKOUT_VERIFY_INTERVAL, never let the true cap be exceeded.
        self._active_lockout_count: int = 0
        self._last_lockout_verify: float = 0.0
        # Fail-closed signal for a violator whose lockout couldn't be
        # persisted because the table was saturated: without this, such a
        # violator's only remaining protection is its own request history's
        # (much shorter) sliding window, not the lockout duration it was
        # told about. Keyed per rate-limit *scope* (the literal prefix each
        # call site puts before the first ":" in its key — "login",
        # "register", "pub_form_submit", etc. — see _scope_of), not
        # globally: a flood saturating one scope's lockout capacity must
        # not fail closed for every other scope sharing this one
        # process-wide limiter instance. Not part of _KeyState — a
        # fundamentally different key space (rate-limit scope, not
        # attacker-influenceable client identifier) — but still bounded by
        # _MAX_SATURATION_SCOPES and swept by _sweep, same as _keys.
        self._saturation_reject_until: dict[str, float] = {}

    @staticmethod
    def _scope_of(key: str) -> str:
        """The rate-limit scope encoded in a tracker key.

        Every caller builds keys as f"{scope}:{identifier}" (see
        check_rate_limit and public_rate_limit's call sites) — split on the
        first ":" only, since the identifier half (an IPv6 address) may
        itself contain colons.
        """
        return key.split(":", 1)[0]

    def _sweep(self, now: float, window_seconds: int) -> None:
        """Periodic maintenance: bound memory and keep the active-lockout
        count from drifting stale forever.

        ``window_seconds`` is used only as the fallback for a key this
        limiter has somehow never recorded a window for; every key evicts
        against its own recorded window.

        Only runs at most once per _EVICTION_INTERVAL, unless the tracked
        evictable (non-actively-locked-out) key count, or the tracked
        saturation-scope count, exceeds its own safety limit — which must
        force an immediate sweep rather than wait, or an unbounded flood of
        distinct keys/scopes grows memory unchecked in between. Evictable
        count is approximated as len(self._keys) - self._active_lockout_
        count rather than computed exactly (which would cost the same
        O(len(self._keys)) scan this throttle exists to bound): since
        _active_lockout_count can only ever be a stale OVER-estimate (see
        its own comment in __init__), this can only ever be a stale UNDER-
        estimate of the true evictable count — so it can delay noticing an
        evictable-count overshoot by up to _EVICTION_INTERVAL, the same
        staleness tolerance already accepted for the periodic throttle
        itself, but can never mistake a table saturated purely with active
        lockouts for one needing eviction, which is what happens using
        len(self._keys) alone once active lockouts fill _MAX_KEYS on their
        own: this call's own body then re-runs its full O(len(self._keys))
        scans on every single subsequent call, forever, since the
        combined total never drops back at or under _MAX_KEYS while
        lockouts stay saturated.
        """
        over_limit = (
            len(self._keys) - self._active_lockout_count > self._MAX_KEYS
            or len(self._saturation_reject_until) > self._MAX_SATURATION_SCOPES
        )
        if not over_limit and now - self._last_eviction < self._EVICTION_INTERVAL:
            return
        self._last_eviction = now

        # Remove records that are both request-stale (per their own
        # recorded window) and not actively locked out. An active lockout
        # is a security *decision* already made, not a soft activity cache
        # — it is only ever removed once it has genuinely expired,
        # regardless of how stale the rest of the record looks.
        stale = [
            k
            for k, st in self._keys.items()
            if (st.lockout_until is None or st.lockout_until <= now)
            and (
                not st.request_times or (now - st.request_times[-1]) > st.window_seconds
            )
        ]
        for k in stale:
            del self._keys[k]

        # Enforce _MAX_KEYS against evictable (non-actively-locked-out)
        # records only, and size the eviction off their own count — not
        # off len(self._keys). Active lockouts already have their own
        # independent cap (_MAX_LOCKOUTS); sizing this eviction off the
        # combined total instead of the evictable count means that once
        # active lockouts alone fill _MAX_KEYS (the two caps share the
        # same default), _MAX_KEYS has no headroom left for ordinary
        # request histories at all — every unlocked entry gets evicted on
        # the very next call, before it can ever accumulate enough history
        # to trip its own max_requests. Two keys alternating one request
        # each then never see their own prior request, so neither ever
        # reaches its limit no matter how many requests either sends —
        # the count-based check is silently defeated for as long as
        # lockouts stay saturated, precisely when the fallback needs to
        # hold. Sizing eviction off the evictable count means unlocked
        # entries keep their own full _MAX_KEYS worth of capacity
        # regardless of how full the (independently-capped) lockout
        # portion is — the two caps compose additively, as intended,
        # rather than the lockout cap silently consuming the key cap.
        if len(self._keys) > self._MAX_KEYS:
            evictable = [
                (k, st)
                for k, st in self._keys.items()
                if st.lockout_until is None or st.lockout_until <= now
            ]
            to_remove = len(evictable) - self._MAX_KEYS
            if to_remove > 0:
                evictable.sort(
                    key=lambda kv: (
                        kv[1].request_times[-1] if kv[1].request_times else 0.0
                    )
                )
                for k, _ in evictable[:to_remove]:
                    del self._keys[k]

        # Remove expired saturation-reject entries, then — if a caller
        # somehow supplied enough distinct scopes to still be over cap —
        # evict the soonest-to-expire remaining ones first: those are also
        # the ones closest to no longer mattering, so this loses the least
        # fail-closed protection per entry removed.
        expired_scopes = [
            scope
            for scope, reject_until in self._saturation_reject_until.items()
            if reject_until <= now
        ]
        for scope in expired_scopes:
            del self._saturation_reject_until[scope]
        if len(self._saturation_reject_until) > self._MAX_SATURATION_SCOPES:
            to_remove = len(self._saturation_reject_until) - self._MAX_SATURATION_SCOPES
            soonest = sorted(
                self._saturation_reject_until.items(), key=lambda kv: kv[1]
            )[:to_remove]
            for scope, _ in soonest:
                del self._saturation_reject_until[scope]

        for group in list(self._group_lockouts):
            self._live_group_lockouts(group, now)

        # Full, exact recompute of the active-lockout count. This is the
        # other half (besides _refresh_active_lockout_count) of keeping
        # the throttled per-call verify from drifting stale indefinitely
        # when no single key's own call ever rediscovers its own expiry.
        self._active_lockout_count = sum(
            1
            for st in self._keys.values()
            if st.lockout_until is not None and st.lockout_until > now
        )
        self._last_lockout_verify = now

    def _live_group_lockouts(self, group: str, now: float) -> int:
        """Drop ``group``'s expired lockouts and count the rest."""
        held = {
            key: until
            for key, until in self._group_lockouts.get(group, {}).items()
            if until > now
        }
        if held:
            self._group_lockouts[group] = held
        else:
            self._group_lockouts.pop(group, None)
        return len(held)

    def _refresh_active_lockout_count(self, now: float) -> bool:
        """Recompute self._active_lockout_count exactly, throttled
        independently of the general periodic sweep — at most once per
        _LOCKOUT_VERIFY_INTERVAL (1 second), far shorter than
        _EVICTION_INTERVAL (60 seconds). Returns whether a real recompute
        happened (False when throttled — the cache is left exactly as it
        was, which the caller must treat as unverified).

        Called only when the cached count already reads at or over
        capacity, immediately before an insertion decision. Relying solely
        on the 60-second periodic sweep would leave a genuinely-emptied
        table reading as saturated for up to 60 seconds (a stale count
        causing a false rejection); refreshing on every single call that
        merely observes the table at capacity would turn a sustained
        attacker's own repeated retries — or any burst of first-time
        violators arriving together — into unbounded full-table-scan work.
        Throttling the *verification* itself to a short, fixed interval
        bounds the scan cost to a fixed per-second rate regardless of call
        volume, while keeping the worst-case staleness far below the
        general sweep's window.
        """
        if now - self._last_lockout_verify < self._LOCKOUT_VERIFY_INTERVAL:
            return False
        self._last_lockout_verify = now
        self._active_lockout_count = sum(
            1
            for st in self._keys.values()
            if st.lockout_until is not None and st.lockout_until > now
        )
        return True

    def is_rate_limited(
        self,
        key: str,
        max_requests: int = 5,
        window_seconds: int = 60,
        lockout_seconds: int = 1800,  # 30 minutes
        lockout_group: str | None = None,
    ) -> tuple[bool, str | None]:
        """
        Check if a request should be rate limited

        Args:
            key: Unique identifier (IP address, user ID, etc.)
            max_requests: Maximum requests allowed in window
            window_seconds: Time window in seconds
            lockout_seconds: Lockout duration after exceeding limits
            lockout_group: What the key belongs to (one address, for a
                per-account key). A group holds at most
                _MAX_LOCKOUTS_PER_GROUP lockouts; past that its keys get the
                plain sliding window, so one address cannot fill the shared
                lockout table by naming many accounts.

        Returns:
            (is_limited, reason)
        """
        current_time = time.time()

        # Capture this key's own state *before* the periodic sweep runs.
        # _sweep's forced-by-recency eviction can remove this exact key's
        # own record if it ranks globally-oldest among an over-cap
        # tracker, even though it is well within its own window (e.g. a
        # 3600s data_export key sitting next to a flood of 60s login
        # keys). Capturing first, and writing a fresh record back
        # explicitly below, means this call's own history/lockout is
        # never silently reset by its own eviction pass.
        existing = self._keys.get(key)
        existing_requests = list(existing.request_times) if existing else []
        existing_lockout_until = existing.lockout_until if existing else None

        self._sweep(current_time, window_seconds)

        scope = self._scope_of(key)

        # Check if currently locked out, using the pre-sweep value
        # captured above, not a fresh lookup that the sweep could have
        # just removed.
        if existing_lockout_until is not None:
            if current_time < existing_lockout_until:
                remaining = int(existing_lockout_until - current_time)
                return True, f"Account locked. Try again in {remaining} seconds"
            else:
                # Lockout expired.
                existing_lockout_until = None
                # Only reset history for a lockout that actually cooled
                # something down. A caller with lockout_seconds=0 —
                # public_rate_limit's in-memory fallback, used by several
                # unauthenticated public endpoints when Redis is down —
                # reads as "expired" on the very next call. Resetting
                # unconditionally would then wipe the in-window request
                # history on every single over-limit request, turning the
                # sliding window into a free reset every max_requests+1'th
                # hit and defeating the limit entirely. A real lockout
                # (lockout_seconds >> window_seconds) still gets the same
                # clean slate as before: every recorded timestamp is
                # already older than window_seconds by the time it
                # expires, so the window filter below would drop them
                # regardless.
                if lockout_seconds > 0:
                    existing_requests = []

        # Clean old requests outside window, using the pre-sweep history
        # captured above.
        filtered_requests = [
            req_time
            for req_time in existing_requests
            if current_time - req_time < window_seconds
        ]

        if len(filtered_requests) >= max_requests:
            if (
                lockout_group is not None
                and lockout_seconds > 0
                and self._live_group_lockouts(lockout_group, current_time)
                >= self._MAX_LOCKOUTS_PER_GROUP
            ):
                # Refused by the window alone. Not a saturated table, so it
                # raises no scope-wide signal and nobody else is affected.
                self._keys[key] = _KeyState(
                    request_times=filtered_requests,
                    window_seconds=window_seconds,
                    lockout_until=None,
                )
                return True, "Too many requests. Please try again later."

            # Too many requests. By this point `key` is guaranteed not to
            # already hold an unexpired lockout — the branch above already
            # returned early if it did — so this is always a *new* entry.
            # Once the table is genuinely saturated, fail closed: don't
            # persist the new one rather than bumping an existing,
            # still-active one out early to make room. This request is
            # rejected either way — the count-based check above already
            # decided that — and every subsequent request from this same
            # key keeps failing it for as long as its request history
            # survives (weaker, but real, fallback protection).
            if self._active_lockout_count >= self._MAX_LOCKOUTS:
                self._refresh_active_lockout_count(current_time)
            # Fresh as of *this* call if the cache's last exact recompute
            # landed on current_time — whether that came from
            # _refresh_active_lockout_count just above, or from _sweep's
            # own recompute earlier in this same call (e.g. a forced sweep
            # on a key count/scope-count overflow). Checking the
            # timestamp directly, rather than trusting only the refresh
            # call's own return value, is what makes both recompute paths
            # count as "verified right now".
            just_verified = self._last_lockout_verify == current_time

            if self._active_lockout_count < self._MAX_LOCKOUTS:
                locked_until = current_time + lockout_seconds
                lockout_until: float | None = locked_until
                # A lockout_seconds=0 caller's own lockout_until equals
                # current_time, which the read-side check (current_time <
                # lockout_until) already treats as immediately expired —
                # never a real active lockout. Counting it here anyway
                # would let a single such key inflate the cached count
                # without limit on repeated retries (each retry reads its
                # own just-set entry as already-expired, resets, and
                # re-enters this branch), eventually reaching capacity
                # with zero genuine active lockouts and routing an
                # unrelated scope's real violator into the saturation
                # fallback instead of its own per-key lockout.
                if lockout_seconds > 0:
                    self._active_lockout_count += 1
                    if lockout_group is not None:
                        held = self._group_lockouts.setdefault(lockout_group, {})
                        held[key] = locked_until
            else:
                # Saturated: this violator's own lockout can't be
                # persisted. Extend this scope's saturation-reject signal
                # so a *later* call from this same key — after its own
                # request history's window_seconds has naturally cleared
                # it — still fails closed instead of silently sailing
                # through with the sliding window's much shorter
                # protection. See the check below.
                lockout_until = None
                # Only commit a long-lived (lockout_seconds, often
                # minutes) scope-wide signal from a count we just proved
                # accurate. Extending it from an unverified, throttled-away
                # read would let a sub-second stale-count race (the real
                # table emptied a moment ago, but the cache hasn't been
                # rechecked yet) block every fresh, no-history client in
                # the scope for the full lockout duration — grossly
                # disproportionate to how briefly the cache was actually
                # wrong. This request is still rejected regardless (the
                # count-based check above already decided that); only the
                # broader signal is deferred to a call that can verify.
                if just_verified:
                    self._saturation_reject_until[scope] = max(
                        self._saturation_reject_until.get(scope, 0.0),
                        current_time + lockout_seconds,
                    )
            self._keys[key] = _KeyState(
                request_times=filtered_requests,
                window_seconds=window_seconds,
                lockout_until=lockout_until,
            )
            return (
                True,
                f"Too many requests. Account locked for {lockout_seconds // 60} minutes",
            )

        # Fail closed during an active saturation event *for this key's
        # own scope*: this call is about to be allowed because
        # filtered_requests shows nothing within window — indistinguishable
        # from a saturated-table violator whose earlier lockout couldn't
        # be persisted, and whose last request has since aged out of
        # window_seconds. A key with *any* live in-window history is
        # unaffected (handled above), so this can only make a request
        # stricter, never looser, and costs nothing once the scope's
        # reject-until has passed.
        reject_until = self._saturation_reject_until.get(scope, 0.0)
        if not filtered_requests and current_time < reject_until:
            # Deliberately does not write a record for `key` here (unlike
            # every other return path) — stateless by design, so it
            # doesn't grow self._keys for an otherwise-untracked key
            # precisely when the tracker is already under saturation
            # pressure.
            remaining = int(reject_until - current_time)
            return True, f"Account locked. Try again in {remaining} seconds"

        # Record this request
        filtered_requests.append(current_time)
        self._keys[key] = _KeyState(
            request_times=filtered_requests,
            window_seconds=window_seconds,
            lockout_until=None,
        )

        return False, None

    def retry_after(self, key: str, window_seconds: int) -> int:
        """Seconds until ``key`` may try again, for a request just refused.

        Not every refusal is a lockout: past an address's share of them, or in
        a full table, only the window applies. The sign-in page holds its form
        for as long as the header says.
        """
        now = time.time()
        state = self._keys.get(key)
        until = max(
            (state.lockout_until if state else None) or 0.0,
            self._saturation_reject_until.get(self._scope_of(key), 0.0),
        )
        return math.ceil(until - now) if until > now else window_seconds


# Global rate limiter instance
rate_limiter = RateLimiter()


async def public_rate_limit(
    key: str,
    max_requests: int,
    window_seconds: int,
    lockout_seconds: int = 0,
) -> tuple[bool, str | None]:
    """Distributed rate-limit for PUBLIC (unauthenticated) routes.

    Public forms, webhooks, and portal/display/calendar endpoints previously
    used only the per-process in-memory ``rate_limiter``, so behind multiple
    uvicorn workers/containers the effective limit was multiplied by process
    count and reset on restart. This helper uses the Redis-backed sliding-window
    limiter (shared across all processes), enforcing any requested lockout on
    that same backend. It only falls back to the in-memory limiter when Redis
    is unavailable — degraded but still protective.

    Returns ``(is_limited, reason)`` to match ``RateLimiter.is_rate_limited``.
    """
    # See check_rate_limit: honours RATE_LIMIT_ENABLED, which production and
    # staging refuse to start with disabled.
    if not settings.RATE_LIMIT_ENABLED:
        return False, None

    from app.core.cache import cache_manager
    from app.core.security import is_rate_limited as redis_rate_limited
    from app.core.security import redis_rate_limit_with_lockout

    redis_client = cache_manager.redis_client
    if cache_manager.is_connected and redis_client:
        try:
            if lockout_seconds > 0:
                return await redis_rate_limit_with_lockout(
                    redis_client,
                    f"public:{key}",
                    max_requests,
                    window_seconds,
                    lockout_seconds,
                )
            limited = await redis_rate_limited(
                key=f"public:{key}",
                limit=max_requests,
                window_seconds=window_seconds,
                fail_closed=False,
                raise_on_error=True,
            )
            return limited, ("rate_limited" if limited else None)
        except Exception as exc:
            if lockout_seconds > 0:
                logger.warning(
                    "Redis public lockout unavailable, using in-memory fallback: {}",
                    exc,
                )

    return rate_limiter.is_rate_limited(
        key=key,
        max_requests=max_requests,
        window_seconds=window_seconds,
        lockout_seconds=lockout_seconds,
    )


async def daily_cap_exceeded(scope: str, limit: int) -> bool:
    """Return True if *scope* has hit its per-UTC-day count *limit*.

    A total (all-IPs) ceiling for unauthenticated resources that trigger
    expensive side effects — e.g. public form submissions that create
    membership-pipeline prospects and send email. Per-IP rate limiting alone
    doesn't stop a distributed flood; this bounds the daily blast radius.

    Backed by an atomic Redis INCR with a ~26h expiry. Fails OPEN when Redis is
    unavailable (availability over the cap) — the per-IP limiter still applies.
    """
    from datetime import datetime, timezone

    from loguru import logger

    from app.core.cache import cache_manager

    if limit <= 0 or not (cache_manager.is_connected and cache_manager.redis_client):
        return False

    day = datetime.now(timezone.utc).strftime("%Y%m%d")
    key = f"daily_cap:{scope}:{day}"
    try:
        count = await cache_manager.redis_client.incr(key)
        if count == 1:
            await cache_manager.redis_client.expire(key, 93600)  # ~26h
        else:
            # Self-heal a missing TTL (Codex, PR #2106): if a prior call's
            # INCR succeeded but its EXPIRE then failed (e.g. a transient
            # Redis blip between the two commands), the key is left counting
            # with no expiry. Without this, it would never reset — once count
            # exceeds limit the scope stays blocked past the next UTC day
            # instead of resetting, denying legitimate traffic indefinitely
            # rather than just for the rest of the current day. ttl() < 0
            # covers "no expiry" (-1); "key doesn't exist" (-2) can't happen
            # here since incr() just created or touched it.
            ttl = await cache_manager.redis_client.ttl(key)
            if ttl < 0:
                await cache_manager.redis_client.expire(key, 93600)
        return bool(count > limit)
    except Exception as exc:
        logger.warning("Daily-cap check failed (allowing): {}", exc)
        return False


async def daily_cap_reached(scope: str, limit: int) -> bool:
    """Whether *scope*'s next call to :func:`daily_cap_exceeded` would be refused.

    Reads the day's count and spends nothing, for a caller that must answer as
    the counted path would without using up the allowance. Fails open like the
    counted check.
    """
    from datetime import datetime, timezone

    from loguru import logger

    from app.core.cache import cache_manager

    if limit <= 0 or not (cache_manager.is_connected and cache_manager.redis_client):
        return False

    day = datetime.now(timezone.utc).strftime("%Y%m%d")
    try:
        count = await cache_manager.redis_client.get(f"daily_cap:{scope}:{day}")
        return int(count or 0) >= limit
    except Exception as exc:
        logger.warning("Daily-cap read failed (allowing): {}", exc)
        return False


# ============================================
# CSRF Protection
# ============================================


class CSRFProtection:
    """
    CSRF token generation and validation
    """

    @staticmethod
    def generate_token() -> str:
        """Generate a secure CSRF token"""
        return secrets.token_urlsafe(32)

    @staticmethod
    def validate_token(request_token: str, session_token: str) -> bool:
        """
        Validate CSRF token using constant-time comparison

        Args:
            request_token: Token from request header
            session_token: Token from session

        Returns:
            True if valid, False otherwise
        """
        if not request_token or not session_token:
            return False

        return text_equals(request_token, session_token)


# ============================================
# Input Sanitization
# ============================================


class InputSanitizer:
    """
    Sanitize and validate user inputs
    """

    @staticmethod
    def sanitize_string(value: str, max_length: int = 1000) -> str:
        """
        Sanitize string input

        - HTML escape
        - Strip dangerous characters
        - Enforce length limits
        """
        if not isinstance(value, str):
            return ""

        # HTML escape *before* truncating — each escaped character (&<>"')
        # expands 3-5x, so truncating first let the escaped output exceed
        # max_length, breaking any caller relying on this as a true bound.
        value = html.escape(value)

        # Truncate to max length
        value = value[:max_length]

        # The cut above can land inside an escaped entity (e.g. "&amp;" ->
        # "&am"), which then renders as literal text instead of the escaped
        # character it stood for (Codex, PR #1917). Every "&" html.escape
        # produced is the start of a "&...;" entity, so if the last one in
        # the truncated tail has no closing ";", the cut landed inside it —
        # drop the partial entity rather than emit corrupted output.
        last_amp = value.rfind("&")
        if last_amp != -1 and ";" not in value[last_amp:]:
            value = value[:last_amp]

        # Remove null bytes
        value = value.replace("\x00", "")

        # Strip leading/trailing whitespace
        value = value.strip()

        return value

    @staticmethod
    def sanitize_email(email: str) -> str:
        """
        Sanitize email address

        - Convert to lowercase
        - Remove whitespace
        - Validate format
        """
        if not isinstance(email, str):
            raise ValueError("Email must be a string")

        email = email.lower().strip()

        # Basic email validation
        if not re.match(
            r"^[a-zA-Z0-9.!#$%&\'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*$",
            email,
        ):
            raise ValueError("Invalid email format")

        # Check for injection attempts
        if "\n" in email or "\r" in email or "%0a" in email or "%0d" in email:
            raise ValueError("Invalid email format")

        if len(email) > 254:
            raise ValueError("Email too long")

        return email

    @staticmethod
    def sanitize_username(username: str) -> str:
        """
        Sanitize username

        - Alphanumeric, underscore, hyphen only
        - 3-32 characters
        """
        if not isinstance(username, str):
            raise ValueError("Username must be a string")

        username = username.strip()

        if not re.match(r"^[a-zA-Z0-9_-]{3,32}$", username):
            raise ValueError(
                "Username must be 3-32 characters (letters, numbers, underscore, hyphen only)"
            )

        return username

    @staticmethod
    def sanitize_phone(phone: str) -> str:
        """
        Sanitize phone number
        """
        if not isinstance(phone, str):
            raise ValueError("Phone must be a string")

        # Remove all non-digit characters except +
        phone = re.sub(r"[^\d+]", "", phone)

        # Basic validation
        if not re.match(r"^\+?[\d]{7,15}$", phone):
            raise ValueError("Invalid phone number format")

        return phone

    @staticmethod
    def validate_url(url: str, allow_http: bool = False) -> str:
        """
        Validate and sanitize URL

        Args:
            url: URL to validate
            allow_http: Whether to allow HTTP (not recommended for production)

        Returns:
            Sanitized URL
        """
        if not isinstance(url, str):
            raise ValueError("URL must be a string")

        url = url.strip()

        # Check protocol
        if not url.startswith("https://"):
            if allow_http and url.startswith("http://"):
                pass  # Allow HTTP in development
            else:
                raise ValueError("URL must use HTTPS")

        # Basic URL validation
        if not re.match(r"^https?://[a-zA-Z0-9.-]+(?:\.[a-zA-Z]{2,})?(?:/.*)?$", url):
            raise ValueError("Invalid URL format")

        # Reject bare IPv4 host literals (e.g. 169.254.169.254, 127.0.0.1) —
        # this function has no callers today, but a raw IP bypassing here
        # would need its own SSRF check before being fetched server-side.
        host = re.match(r"^https?://([^/]+)", url)
        if host and re.fullmatch(
            r"\d{1,3}(?:\.\d{1,3}){3}", host.group(1).split(":")[0]
        ):
            raise ValueError("URL host must be a domain name, not a bare IP address")

        return url


# ============================================
# Security Headers Middleware
# ============================================


class RequestSizeLimitMiddleware:
    """Reject oversized request bodies to prevent memory-exhaustion DoS.

    Pure ASGI (see the module note on avoiding BaseHTTPMiddleware). Enforces a
    hard body-size ceiling two ways:
    1. Fast path — reject up front with 413 when the declared Content-Length
       exceeds the cap, before any body is read.
    2. Slow path — wrap ``receive`` and count streamed bytes, signalling
       disconnect once the cap is passed, so a client that omits or lies about
       Content-Length (chunked upload) still cannot force unbounded buffering.
       The app's response to that disconnect is replaced with the same 413,
       unless the app had already started responding before the cap was hit.
    """

    def __init__(self, app: ASGIApp, max_body_size: int) -> None:
        self.app = app
        self.max_body_size = max_body_size

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        for name, value in scope.get("headers") or []:
            if name == b"content-length":
                try:
                    declared = int(value)
                except ValueError:
                    break
                if declared > self.max_body_size:
                    await self._send_413(send)
                    return
                break

        received = 0
        exceeded = False
        response_started = False
        replaced = False

        async def limited_receive() -> Message:
            nonlocal received, exceeded
            if exceeded:
                # Never pull more of an oversized body from the client, however
                # often the app asks.
                return {"type": "http.disconnect"}
            message = await receive()
            if message["type"] == "http.request":
                received += len(message.get("body", b"") or b"")
                if received > self.max_body_size:
                    # Body exceeded the cap despite the header check (missing or
                    # dishonest Content-Length). Signal disconnect so the app
                    # stops consuming the oversized body.
                    exceeded = True
                    return {"type": "http.disconnect"}
            return message

        async def limited_send(message: Message) -> None:
            nonlocal response_started, replaced
            if message["type"] == "http.response.start":
                if exceeded:
                    # Whatever the app answers to the synthetic disconnect
                    # (FastAPI's 400 "error parsing the body", or a success
                    # from an endpoint that ignores it) would hide that the
                    # body was simply too large.
                    # CORSMiddleware sits inside this one, so the CORS headers
                    # it put on the app's response are carried over; without
                    # them a browser hides the 413 from a cross-origin caller.
                    replaced = True
                    await self._send_413(
                        send,
                        [
                            (name, value)
                            for name, value in message.get("headers") or []
                            if name.lower().startswith(b"access-control-")
                            or name.lower() == b"vary"
                        ],
                    )
                    return
                response_started = True
            elif replaced:
                return
            await send(message)

        try:
            await self.app(scope, limited_receive, limited_send)
        except Exception:
            # An app that lets the synthetic disconnect escape (e.g. Starlette's
            # ClientDisconnect) is answered with the 413 it stands for.
            if not exceeded or response_started or replaced:
                raise
            await self._send_413(send)
            return
        if exceeded and not response_started and not replaced:
            await self._send_413(send)

    @staticmethod
    async def _send_413(
        send: Send, extra_headers: list[tuple[bytes, bytes]] | None = None
    ) -> None:
        await send(
            {
                "type": "http.response.start",
                "status": 413,
                "headers": [(b"content-type", b"application/json")]
                + (extra_headers or []),
            }
        )
        await send(
            {
                "type": "http.response.body",
                "body": b'{"detail":"Request body too large"}',
            }
        )


class SecurityHeadersMiddleware:
    """
    Add security headers to all responses.

    Implemented as a pure ASGI middleware (not BaseHTTPMiddleware) to avoid
    the response-wrapping behaviour of BaseHTTPMiddleware which can strip
    Set-Cookie headers when multiple BaseHTTPMiddleware layers are stacked.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app
        # Built once at startup, not per request: the CAPTCHA provider is fixed
        # by env config and cannot change while the process runs.
        self._headers = self._build_headers()

    # Pre-build the static header list once (all values are constant).
    _STATIC_HEADERS: list[tuple[bytes, bytes]] = [
        (b"strict-transport-security", b"max-age=31536000; includeSubDomains"),
        (b"x-content-type-options", b"nosniff"),
        (b"x-frame-options", b"DENY"),
        (b"x-xss-protection", b"1; mode=block"),
        (b"referrer-policy", b"strict-origin-when-cross-origin"),
        # Camera scanners are a first-party platform feature. ``self`` keeps
        # camera access unavailable to embedded third-party origins.
        (b"permissions-policy", b"geolocation=(), microphone=(), camera=(self)"),
    ]

    @staticmethod
    def _build_headers() -> list[tuple[bytes, bytes]]:
        """Static headers plus a CSP widened for the configured CAPTCHA widget.

        The CAPTCHA widget loads a script from, and renders an iframe served by,
        the provider's origin. Under the default ``script-src 'self'`` CSP the
        browser blocks both, and the failure presents as "the challenge never
        appears" rather than as anything naming the CSP — so the policy has to
        know about the provider. Origins are added only for the provider that is
        actually configured; with CAPTCHA off the policy is byte-for-byte what
        it was before.

        Imported here rather than at module scope because app.core.captcha
        imports get_client_ip from this module. __init__ runs at app startup,
        well after both modules have finished importing.
        """
        from app.core.captcha import get_widget_origins

        origins = get_widget_origins()
        extra = (" " + " ".join(origins)) if origins else ""
        # frame-src is omitted entirely when CAPTCHA is off: default-src 'self'
        # already covers frames, so emitting it would change the header for
        # every deployment without changing what any of them allow.
        frame_src = f"frame-src 'self'{extra}; " if origins else ""

        csp = (
            "default-src 'self'; "
            f"script-src 'self'{extra}; "
            "style-src 'self' 'unsafe-inline'; "
            "style-src-elem 'self' 'unsafe-inline'; "
            "style-src-attr 'unsafe-inline'; "
            "img-src 'self' data: blob:; "
            "font-src 'self'; "
            f"connect-src 'self'{extra}; "
            "object-src 'none'; "
            f"{frame_src}"
            "frame-ancestors 'none'; "
            "base-uri 'self'; "
            "form-action 'self'; "
            "upgrade-insecure-requests"
        )
        return [
            *SecurityHeadersMiddleware._STATIC_HEADERS,
            (b"content-security-policy", csp.encode("ascii")),
        ]

    _API_CACHE_HEADERS: list[tuple[bytes, bytes]] = [
        (b"cache-control", b"no-store, no-cache, must-revalidate, proxy-revalidate"),
        (b"pragma", b"no-cache"),
        (b"expires", b"0"),
    ]

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        path: str = scope.get("path", "")
        is_api = path.startswith("/api/")

        async def send_with_headers(message: Message) -> None:
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                headers.extend(self._headers)
                if is_api:
                    headers.extend(self._API_CACHE_HEADERS)
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_headers)


# ============================================
# Rate Limiting Dependency
# ============================================


async def check_rate_limit(
    request: Request,
    max_requests: int = 5,
    window_seconds: int = 60,
    lockout_seconds: int = 1800,
    scope: str = "auth",
    account: str | None = None,
    *,
    across_addresses: bool = False,
) -> None:
    """
    Dependency to check rate limits.

    Tries Redis-backed distributed rate limiting first (for multi-instance
    deployments).  Falls back to the in-memory ``rate_limiter`` when Redis
    is unavailable.

    ``scope`` isolates each operation into its own counter. Without it, every
    auth limiter (login, token refresh, password reset, change-password, ...)
    shared a single ``auth:{ip}`` bucket, so unrelated operations drained each
    other's budget — e.g. the token refreshes fired after a password change
    (which revokes all sessions) would exhaust the login limit and 429 the
    user's legitimate re-login. Each scope now tracks independently.

    ``account``, when given, narrows the bucket to that account at this
    address, so members sharing an address do not spend each other's
    allowance. It is appended after a ``#`` (which neither an IPv4 nor an IPv6
    address contains), leaving the scope prefix ``_scope_of`` reads unchanged.

    ``across_addresses=True`` counts ``account`` once wherever it comes from,
    in place of once per address: for an action a signed-in member takes that
    sends something, where a member on several networks at once must not get
    the allowance on each. Sign-in keeps the per-address bucket, since before
    sign-in the account is only what the request claims. The address is left
    out of the key entirely, and ``*`` stands in for it, which no address is.

    ``lockout_seconds=0`` on the in-memory fallback means the plain sliding
    window, the same behaviour Redis gives — no lockout beyond it.

    Usage:
        @router.post("/endpoint", dependencies=[Depends(check_rate_limit)])
    """
    # SEC: RATE_LIMIT_ENABLED existed in config but was read by nothing, so an
    # operator who set it False got rate limiting anyway and no warning. It now
    # does what it says. Production and staging refuse to start with it off
    # (see validate_security_config), so the switch cannot weaken a real
    # deployment — it exists for fuzzing and load tests, where the limiter
    # otherwise masks the behaviour under test.
    if not settings.RATE_LIMIT_ENABLED:
        return

    if across_addresses:
        if not account:
            raise ValueError("across_addresses needs an account to count")
        identifier = f"*#{account}"
        lockout_group = None
    else:
        # Use the proxy-aware client IP so that, behind a reverse proxy (nginx,
        # Docker, load balancer), each real client gets its own bucket. Keying on
        # request.client.host would collapse every client to the proxy's IP —
        # letting 5 failed logins from any one client trip the shared bucket and
        # lock out everyone (global DoS). get_client_ip() only trusts forwarded
        # headers from configured TRUSTED_PROXY_IPS, so it is not spoofable.
        client_ip = get_client_ip(request)
        identifier = f"{client_ip}#{account}" if account else client_ip
        lockout_group = f"{scope}:{client_ip}" if account else None

    # Try Redis-backed sliding-window rate limiting first
    try:
        from app.core.cache import cache_manager
        from app.core.security import is_rate_limited as redis_rate_limited

        if cache_manager.is_connected and cache_manager.redis_client:
            exceeded = await redis_rate_limited(
                key=f"auth:{scope}:{identifier}",
                limit=max_requests,
                window_seconds=window_seconds,
                fail_closed=False,
                # CI-11: without raise_on_error the helper swallows its own
                # Redis errors and returns False ("not limited"), so the
                # ``except`` below never ran and the request was limited by
                # neither backend. Re-raising is what makes the documented
                # in-memory fallback reachable when Redis is connected but a
                # command transiently fails. ``fail_closed=False`` still governs
                # the separate "Redis not connected at all" case, which the
                # ``is_connected`` guard above already routes to the fallback.
                raise_on_error=True,
            )
            if exceeded:
                raise HTTPException(
                    status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                    detail="Too many requests. Please try again later.",
                    headers={"Retry-After": str(window_seconds)},
                )
            return
    except HTTPException:
        raise
    except Exception:
        pass  # Redis unavailable — fall through to in-memory limiter

    # Fallback: in-memory rate limiter
    is_limited, reason = rate_limiter.is_rate_limited(
        key=f"{scope}:{identifier}",
        max_requests=max_requests,
        window_seconds=window_seconds,
        lockout_seconds=lockout_seconds,
        lockout_group=lockout_group,
    )

    if is_limited:
        retry_after = rate_limiter.retry_after(f"{scope}:{identifier}", window_seconds)
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            # With no lockout the limiter's own reason ("locked for 0
            # minutes") would be wrong.
            detail=(reason if lockout_seconds else None)
            or "Too many requests. Please try again later.",
            headers={"Retry-After": str(retry_after)},
        )


# Sign-in limits (owner decision of 2026-11-01, "Sign-in From a Shared Station
# Address" in docs/KNOWN_LIMITATIONS.md). A station's members share one public
# address, so the tight limit is counted per account *at* an address: member A's
# typos no longer spend member B's allowance, and on the in-memory fallback the
# 30-minute lockout lands on that one account at that address, not on everyone
# behind it. The per-address backstop is looser — sized for a shift change — and
# exists so one address cannot try accounts without bound; it is a plain
# sliding window (no lockout), the same on Redis and the fallback. The
# cross-account case is also covered by account lockout and the suspicious-IP
# throttle (app/core/suspicious_ip.py), which count failures and are unchanged.
#
# infrastructure/nginx/{nginx.conf,docker.conf} size their per-address
# login_limit zone to LOGIN_ADDRESS_MAX_ATTEMPTS per minute; change them
# together (tests/test_login_rate_limit_per_account.py checks it).
LOGIN_ACCOUNT_MAX_ATTEMPTS = 5
LOGIN_ACCOUNT_WINDOW_SECONDS = 60
LOGIN_ACCOUNT_LOCKOUT_SECONDS = 1800
LOGIN_ADDRESS_MAX_ATTEMPTS = 30
LOGIN_ADDRESS_WINDOW_SECONDS = 60


def login_account_key(identifier: str) -> str:
    """The limiter key for a submitted username or email.

    Normalised (trimmed, case-folded) so "Alice" and "alice " are one account,
    and hashed so no member's username or address is written into Redis keys
    or limiter state.
    """
    normalised = identifier.strip().casefold()
    return "name:" + hashlib.sha256(normalised.encode("utf-8")).hexdigest()[:32]


async def _unattributed() -> None:
    return None


def rate_limit_login(account=None):
    """Sign-in rate limit: 5 per account per address a minute, 30 per address.

    ``account`` is a FastAPI dependency returning the account the attempt is
    for (``None`` when it cannot be told), resolved by each route from what it
    has: the submitted username on ``/login``, the pending-MFA token's member on
    ``/mfa/login``, the session's member on the signed-in routes. Attempts with
    no account share one allowance per address, as every attempt used to.
    """

    async def _dependency(
        request: Request, account_key: str | None = Depends(account or _unattributed)
    ) -> None:
        # The backstop first, so an attempt it refuses does not also count
        # against the account.
        await check_rate_limit(
            request,
            max_requests=LOGIN_ADDRESS_MAX_ATTEMPTS,
            window_seconds=LOGIN_ADDRESS_WINDOW_SECONDS,
            lockout_seconds=0,
            scope="login_address",
        )
        await check_rate_limit(
            request,
            max_requests=LOGIN_ACCOUNT_MAX_ATTEMPTS,
            window_seconds=LOGIN_ACCOUNT_WINDOW_SECONDS,
            lockout_seconds=LOGIN_ACCOUNT_LOCKOUT_SECONDS,
            scope="login",
            account=account_key or "-",
        )

    return Depends(_dependency)


def rate_limit_register():
    """Stricter rate limit for registration: 3 attempts per 60 seconds."""

    async def _dependency(request: Request) -> None:
        await check_rate_limit(
            request,
            max_requests=3,
            window_seconds=60,
            lockout_seconds=1800,
            scope="register",
        )

    return Depends(_dependency)


# The same split as sign-in, for the other requests a room of people makes at
# once: opening the app at the start of a drill (each renews a session that
# lapsed), and a class of new members setting passwords. Counted per address
# alone, the eleventh to renew, the sixth to use a link and the fourth to ask
# for one were turned away. The address limits are plain sliding windows.
REFRESH_ADDRESS_MAX_ATTEMPTS = 120
RESET_REQUEST_ADDRESS_MAX_ATTEMPTS = 15
RESET_LINK_ADDRESS_MAX_ATTEMPTS = 100


async def _check_account_and_address(
    request: Request,
    account_key: str | None,
    *,
    scope: str,
    max_requests: int,
    address_max: int,
    window_seconds: int,
    lockout_seconds: int,
) -> None:
    # The address first, so an attempt it refuses is not also counted
    # against the account.
    await check_rate_limit(
        request,
        max_requests=address_max,
        window_seconds=window_seconds,
        lockout_seconds=0,
        scope=f"{scope}_address",
    )
    await check_rate_limit(
        request,
        max_requests=max_requests,
        window_seconds=window_seconds,
        lockout_seconds=lockout_seconds,
        scope=scope,
        account=account_key or "-",
    )


def rate_limit_password_reset(account=None):
    """Asking for a reset link: 3 per address asked about, 15 per network
    address, in 5 minutes.

    ``account`` is a dependency returning whose link is asked for, as in
    ``rate_limit_login``.
    """

    async def _dependency(
        request: Request, account_key: str | None = Depends(account or _unattributed)
    ) -> None:
        await _check_account_and_address(
            request,
            account_key,
            scope="password_reset",
            max_requests=3,
            address_max=RESET_REQUEST_ADDRESS_MAX_ATTEMPTS,
            window_seconds=300,
            lockout_seconds=1800,
        )

    return Depends(_dependency)


def rate_limit_password_reset_token(link=None):
    """Rate limit for opening and submitting a reset link: 10 per link and 100
    per network address, in 5 minutes.

    A separate scope from the request budget above. Requesting, opening and
    submitting used to share three requests, so one reload of the link or one
    refused password locked a member out for five minutes (W03-7). The token is
    384 random bits, so this budget guards against noise, not guessing.
    """

    async def _dependency(
        request: Request, link_key: str | None = Depends(link or _unattributed)
    ) -> None:
        await _check_account_and_address(
            request,
            link_key,
            scope="password_reset_token",
            max_requests=10,
            address_max=RESET_LINK_ADDRESS_MAX_ATTEMPTS,
            window_seconds=300,
            lockout_seconds=1800,
        )

    return Depends(_dependency)


def rate_limit_token_refresh(account=None):
    """Token refresh: 10 per member at an address and 120 per address a minute."""

    async def _dependency(
        request: Request, account_key: str | None = Depends(account or _unattributed)
    ) -> None:
        await _check_account_and_address(
            request,
            account_key,
            scope="token_refresh",
            max_requests=10,
            address_max=REFRESH_ADDRESS_MAX_ATTEMPTS,
            window_seconds=60,
            lockout_seconds=600,
        )

    return Depends(_dependency)


def rate_limit_passkey():
    """Rate limit passkey challenges and management: 20 per 60 seconds.

    Kept off the login bucket. Issuing a challenge proves nothing, and the
    sign-in screen fetches a fresh one after every cancelled or failed prompt,
    so counting them against login's 5 per minute would lock a station's
    shared address out of signing in. The requests that check a credential
    (``/mfa/login``, ``/step-up``, ``/passkeys/register``) stay on the login
    bucket.
    """

    async def _dependency(request: Request) -> None:
        await check_rate_limit(
            request,
            max_requests=20,
            window_seconds=60,
            lockout_seconds=600,
            scope="passkey",
        )

    return Depends(_dependency)


def rate_limit_password_change():
    """Rate limit password changes: 5 per 60 seconds, on its own bucket.

    Kept separate from the login bucket: a password change revokes all
    sessions and forces an immediate re-login, so counting it against the
    login limit would eat into the very budget the user needs to sign back
    in with their new password.
    """

    async def _dependency(request: Request) -> None:
        await check_rate_limit(
            request,
            max_requests=5,
            window_seconds=60,
            lockout_seconds=1800,
            scope="password_change",
        )

    return Depends(_dependency)


# ============================================
# CSRF Protection Dependency
# ============================================


async def verify_csrf_token(request: HTTPConnection) -> None:
    """
    Dependency to verify CSRF token on state-changing requests.

    **Primary CSRF defence**: auth cookies are set with ``SameSite=Strict``
    which prevents the browser from sending them on any cross-site
    request, making traditional CSRF attacks impossible.

    This dependency provides a *defence-in-depth* double-submit check:
    the frontend reads a non-httpOnly ``csrf_token`` cookie and echoes it
    in the ``X-CSRF-Token`` header.  An attacker on a different origin
    cannot read the cookie and therefore cannot forge the header.

    Usage:
        @router.post("/endpoint", dependencies=[Depends(verify_csrf_token)])
    """
    # Skip CSRF for WebSocket connections — CSRF attacks exploit automatic
    # cookie sending on cross-origin HTTP requests; WebSocket endpoints use
    # their own JWT-based authentication during the handshake.
    if request.scope["type"] == "websocket":
        return

    # Skip CSRF for safe methods
    if request.scope["method"] in {"GET", "HEAD", "OPTIONS"}:
        return

    # Skip for onboarding endpoints — they implement their own session-based
    # CSRF validation via validate_session().  The global double-submit check
    # conflicts after createSystemOwner sets the auth csrf_token cookie while
    # the onboarding client continues sending its own session CSRF token.
    request_path = request.scope.get("path", "")
    if request_path.startswith("/api/v1/onboarding"):
        return

    # Double-submit cookie pattern: compare header value against cookie
    request_token = request.headers.get("X-CSRF-Token")
    cookie_token = request.cookies.get("csrf_token")

    if not cookie_token:
        # No CSRF cookie. The login/refresh response sets the csrf_token cookie
        # together with the auth cookies, so an authenticated (cookie-bearing)
        # caller should always have it. Distinguish the two cases:
        #   - Cookie-authenticated request (access_token cookie present) but no
        #     csrf_token cookie: anomalous (stripped cookie / cross-site attempt)
        #     — reject, rather than silently skipping the double-submit check.
        #   - No session cookie at all (unauthenticated, or a Bearer-token API
        #     client whose header is not auto-sent by browsers and so is not
        #     CSRF-exploitable): nothing to protect — allow.
        if request.cookies.get("access_token"):
            raise CodedHTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Missing CSRF token",
                error_code=ErrorCode.AUTH_CSRF_MISSING,
            )
        return

    if not request_token or not CSRFProtection.validate_token(
        request_token, cookie_token
    ):
        raise CodedHTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid CSRF token",
            error_code=ErrorCode.AUTH_CSRF_INVALID,
        )


# ============================================
# Audit Logging
# ============================================


# ============================================
# Helper Functions
# ============================================


def get_client_ip(request: Request) -> str:
    """Get client IP address from request.

    Only trusts forwarded headers when the direct peer IP is in the configured
    TRUSTED_PROXY_IPS list (SEC-16). This prevents clients from spoofing their
    IP to bypass rate limiting or geo-blocking.

    When the peer is a trusted proxy, the real client is the **right-most**
    X-Forwarded-For entry that is not itself a trusted proxy. This is critical:
    nginx appends to XFF via ``$proxy_add_x_forwarded_for``, so a client-supplied
    left-most value (e.g. a forged allowlisted or non-blocked IP) would be
    spoofable. Walking from the right and skipping trusted proxies yields the
    proxy-appended peer, which the client cannot forge.

    When TRUSTED_PROXY_IPS is empty (default), forwarded headers are never
    trusted — a secure-by-default stance. Deployments behind a reverse proxy
    (nginx, Docker, load balancer) MUST set TRUSTED_PROXY_IPS to the proxy's
    IP(s) so that real client IPs are resolved correctly.
    """
    from app.core.config import settings

    direct_ip = request.client.host if request.client else "unknown"

    # Forwarded headers are only trustworthy if the direct peer is a known proxy.
    # is_trusted_proxy supports both exact IPs and CIDR ranges, and returns False
    # when nothing is configured (secure default).
    if not settings.is_trusted_proxy(direct_ip):
        return direct_ip

    forwarded_for: str | None = request.headers.get("X-Forwarded-For")
    if forwarded_for:
        hops = [h.strip() for h in forwarded_for.split(",") if h.strip()]
        # The right-most entry is appended by our trusted proxy; the first hop
        # from the right that is NOT a trusted proxy is the real client. Any
        # client-forged values sit further left and are never reached.
        for hop in reversed(hops):
            if not settings.is_trusted_proxy(hop):
                return hop

    # XFF absent or entirely trusted proxies — fall back to X-Real-IP (nginx
    # sets it to $remote_addr, which clients cannot append to), then the peer.
    real_ip: str | None = request.headers.get("X-Real-IP")
    if real_ip:
        return real_ip.strip()
    return direct_ip


def get_user_agent(request: Request) -> str | None:
    """Get user agent from request"""
    user_agent: str | None = request.headers.get("User-Agent")
    return user_agent


# ============================================
# IP/Country Blocking Middleware
# ============================================


class _ExceptionCache:
    """Bounded, short-lived memo of the allowlist-exception lookup (pitfall 9).

    Only requests the country check would block reach the lookup, but a
    blocked address hammering the API would otherwise cost a query each time.
    Entries live ``TTL_SECONDS``, so an approval takes effect within that; a
    revocation clears the cache in every worker at once (see
    ``invalidate_ip_exception_cache``). Past ``MAX_ENTRIES`` the oldest entry
    is dropped.
    """

    TTL_SECONDS = 60.0
    MAX_ENTRIES = 10_000

    def __init__(self) -> None:
        self._entries: "OrderedDict[str, tuple[bool, float]]" = OrderedDict()

    def get(self, ip: str) -> bool | None:
        entry = self._entries.get(ip)
        if entry is None:
            return None
        allowed, expires = entry
        if expires < time.monotonic():
            del self._entries[ip]
            return None
        return allowed

    def put(self, ip: str, allowed: bool) -> None:
        self._entries[ip] = (allowed, time.monotonic() + self.TTL_SECONDS)
        self._entries.move_to_end(ip)
        while len(self._entries) > self.MAX_ENTRIES:
            self._entries.popitem(last=False)

    def clear(self) -> None:
        self._entries.clear()


_exception_cache = _ExceptionCache()


def invalidate_ip_exception_cache() -> None:
    """Forget every cached exception answer in this worker.

    Called when an exception is revoked, so the address is looked up again on
    its next request instead of riding a cached "allowed" for up to
    ``TTL_SECONDS``. Other workers are reached through
    ``geoip_sync.publish_ip_exception_invalidation``.
    """
    _exception_cache.clear()


async def _has_ip_exception(client_ip: str) -> bool:
    """Whether ``client_ip`` holds an approved allowlist exception (INT2-28).

    Fails closed: a lookup error leaves the request blocked and is not cached,
    so the next request asks again.
    """
    cached = _exception_cache.get(client_ip)
    if cached is not None:
        return cached
    try:
        from app.core.database import async_session_factory
        from app.services.ip_security_service import ip_security_service

        async with async_session_factory() as db:
            allowed = await ip_security_service.ip_has_active_allowlist_exception(
                db, client_ip
            )
    except Exception as exc:
        # Any failure keeps the block: an exception is a relaxation, and a
        # control that relaxes when its own lookup breaks is not a control.
        from loguru import logger

        logger.error(f"IP exception lookup failed for {client_ip}: {exc}")
        return False
    _exception_cache.put(client_ip, allowed)
    return allowed


class IPBlockingMiddleware:
    """
    Middleware for IP-based and country-based access control.

    Implemented as a pure ASGI middleware (not BaseHTTPMiddleware) to avoid
    stripping Set-Cookie headers when multiple middleware layers are stacked
    (SEC-15).

    Features:
    - Blocks requests from specified countries (geo-blocking)
    - Logs all blocked attempts for security auditing
    - Integrates with GeoIP service for country lookup

    An approved allowlist ``IPException`` lets its exact address past the
    country block (owner decision INT2-28). This layer runs pre-auth with no
    tenant context, so the lookup is keyed on the single address alone: PR
    #1544 removed an earlier version that unioned every org's exceptions into
    one list, and this does not bring that back. It runs only for a request
    the country check would block, and its answers are cached briefly in a
    bounded map (``_ExceptionCache``). If the lookup fails the request stays
    blocked.
    """

    # Paths that bypass IP blocking (health checks, onboarding, etc.)
    # Onboarding must be accessible from any location since it's the
    # first-time setup process before any configuration exists.
    # /health/detailed is deliberately absent: it reports configuration and
    # host load, so a blocked IP or country must not be able to reach it.
    BYPASS_PATHS = {"/health", "/"}
    BYPASS_PREFIXES = ("/api/v1/onboarding",)

    def __init__(
        self,
        app: ASGIApp,
        enabled: bool = True,
        log_blocked_attempts: bool = True,
    ):
        self.app = app
        self.enabled = enabled
        self.log_blocked_attempts = log_blocked_attempts

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Process request and check IP/country restrictions."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        # Skip if disabled
        if not self.enabled:
            await self.app(scope, receive, send)
            return

        path: str = scope.get("path", "")

        # Skip health check and onboarding endpoints
        if path in self.BYPASS_PATHS:
            await self.app(scope, receive, send)
            return

        # Skip paths with bypass prefixes (e.g., onboarding)
        if any(path.startswith(prefix) for prefix in self.BYPASS_PREFIXES):
            await self.app(scope, receive, send)
            return

        request = Request(scope)

        # Get client IP
        client_ip = get_client_ip(request)

        # Check if IP should be blocked
        from app.core.geoip import get_geoip_service

        geoip = get_geoip_service()
        if geoip:
            # This middleware runs before authentication and therefore has no
            # trustworthy tenant context. Tenant-scoped IP exceptions cannot
            # safely be applied here: doing so would let one tenant relax the
            # geo-blocking policy for every other tenant.
            is_blocked, reason = geoip.is_ip_blocked(client_ip, set())
            if is_blocked and await _has_ip_exception(client_ip):
                is_blocked = False

            if is_blocked:
                # Log the blocked attempt
                if self.log_blocked_attempts:
                    await self._log_blocked_attempt(request, client_ip, reason)

                # Return 403 Forbidden as a raw ASGI response
                import json

                body = json.dumps(
                    {
                        "detail": "Access denied from your location",
                        "error_code": "GEO_BLOCKED",
                    }
                ).encode("utf-8")
                await send(
                    {
                        "type": "http.response.start",
                        "status": 403,
                        "headers": [
                            (b"content-type", b"application/json"),
                            (b"content-length", str(len(body)).encode()),
                        ],
                    }
                )
                await send(
                    {
                        "type": "http.response.body",
                        "body": body,
                    }
                )
                return

            # Add geo info to request state for downstream use
            geo_info = geoip.lookup_ip(client_ip)
            scope.setdefault("state", {})
            scope["state"]["geo_info"] = geo_info
            scope["state"]["client_ip"] = client_ip

        await self.app(scope, receive, send)

    async def _log_blocked_attempt(
        self, request: Request, client_ip: str, reason: str
    ) -> None:
        """Log blocked access attempt to database."""
        try:
            from app.core.geoip import get_geoip_service

            geoip = get_geoip_service()
            geo_info = geoip.lookup_ip(client_ip) if geoip else {}

            # Log using loguru (immediate)
            from loguru import logger

            logger.warning(
                f"BLOCKED ACCESS: IP={client_ip}, "
                f"Country={geo_info.get('country_code', 'unknown')}, "
                f"Reason={reason}, "
                f"Path={request.url.path}"
            )

            # Log to database asynchronously for audit trail
            try:
                from app.core.audit import log_audit_event
                from app.core.database import async_session_factory
                from app.models.ip_security import BlockedAccessAttempt

                async with async_session_factory() as db:
                    await log_audit_event(
                        db=db,
                        event_type="security.ip_blocked",
                        event_category="security",
                        severity="critical",
                        event_data={
                            "ip_address": client_ip,
                            "country_code": geo_info.get("country_code", "unknown"),
                            "reason": reason,
                            "path": str(request.url.path),
                            "method": request.method,
                            "user_agent": request.headers.get("user-agent", ""),
                        },
                        ip_address=client_ip,
                    )
                    # The GET /ip-security/blocked-attempts admin view reads
                    # this table directly (not audit_logs), so a block that
                    # never inserts one is invisible there even though it
                    # was correctly denied and audit-logged above.
                    db.add(
                        BlockedAccessAttempt(
                            ip_address=client_ip,
                            country_code=geo_info.get("country_code"),
                            country_name=geo_info.get("country_name"),
                            block_reason=reason,
                            request_path=str(request.url.path)[:500],
                            request_method=request.method[:10],
                            user_agent=request.headers.get("user-agent", ""),
                        )
                    )
                    await db.commit()
            except Exception as db_err:
                logger.error(f"Failed to write blocked attempt to database: {db_err}")

        except Exception as e:
            from loguru import logger

            logger.error(f"Failed to log blocked attempt: {e}")


# ============================================
# IP Logging Middleware
# ============================================

# Matches generate_request_id()'s output (uuid4().hex[:16]) exactly, so an
# incoming X-Request-ID is only ever reused when it can't carry anything but
# hex characters — never interpolated into logs/headers unvalidated.
_REQUEST_ID_RE = re.compile(r"[0-9a-f]{16}")


class IPLoggingMiddleware:
    """
    Middleware for logging all request IP addresses and geo information.

    Provides comprehensive request logging for security auditing, except for
    the anonymous suggestion-box and ballot submission routes.
    Also assigns a unique request ID (UUID4-hex) for log correlation,
    logs request method/path/status/duration at INFO level, and
    binds the request_id to the Loguru context for the duration of
    the request.

    Implemented as a pure ASGI middleware (not BaseHTTPMiddleware) to avoid
    stripping Set-Cookie headers during response wrapping.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        from loguru import logger

        from app.core.geoip import get_geoip_service
        from app.core.logging import (
            generate_request_id,
            is_unlogged_access_path,
            request_id_ctx,
        )

        request = Request(scope)
        unlogged = is_unlogged_access_path(request.url.path)

        # Reuse an incoming request ID only if it matches the format we
        # generate (16 lowercase hex chars) — an unvalidated client-supplied
        # value is interpolated verbatim into log lines and the response
        # header below, so accepting anything let a client inject fake log
        # entries (e.g. embedded newlines) under a forged, distinct id.
        _incoming_request_id = request.headers.get("X-Request-ID")
        if _incoming_request_id and _REQUEST_ID_RE.fullmatch(_incoming_request_id):
            request_id = _incoming_request_id
            request_id_ctx.set(request_id)
        else:
            request_id = generate_request_id()

        client_ip = get_client_ip(request)
        user_agent = get_user_agent(request)

        # Get geo info if available
        geo_info: dict = {}
        geoip = get_geoip_service()
        if geoip:
            geo_info = geoip.lookup_ip(client_ip)

        # Store in request state
        request.state.client_ip = client_ip
        request.state.user_agent = user_agent
        request.state.geo_info = geo_info
        request.state.request_id = request_id

        # Log incoming request at debug level
        if not unlogged:
            logger.debug(
                f"Request: {request.method} {request.url.path} | "
                f"IP: {client_ip} | "
                f"Country: {geo_info.get('country_code', 'unknown')} | "
                f"Request-ID: {request_id}"
            )

        # Track timing and response status
        start = time.monotonic()
        response_status = 0

        async def send_with_request_id(message: Message) -> None:
            nonlocal response_status
            if message["type"] == "http.response.start":
                response_status = message.get("status", 0)
                headers = list(message.get("headers", []))
                headers.append((b"x-request-id", request_id.encode()))
                message = {**message, "headers": headers}
            await send(message)

        await self.app(scope, receive, send_with_request_id)

        duration_ms = (time.monotonic() - start) * 1000

        # Log completed request at INFO level (skip health checks to reduce noise)
        path = request.url.path
        if not unlogged and path not in ("/health", "/health/detailed"):
            logger.info(
                f"{request.method} {path} → {response_status} "
                f"({duration_ms:.0f}ms) [rid={request_id}]"
            )


# ============================================
# Security Monitoring Integration Middleware
# ============================================


def _route_template_pattern(template: str) -> "re.Pattern[str]":
    """Compile a route template ("/a/{id}/export") into a full-path regex.

    Each ``{param}`` matches exactly one path segment, so a template cannot
    swallow a longer, unrelated path.
    """
    parts = re.split(r"\{[^/{}]+\}", template)
    return re.compile("[^/]+".join(re.escape(part) for part in parts))


class SecurityMonitoringMiddleware:
    """
    Middleware for real-time security monitoring.

    Implemented as a pure ASGI middleware (not BaseHTTPMiddleware) to avoid
    stripping Set-Cookie headers when multiple middleware layers are stacked
    (SEC-15).

    Integrates with the SecurityMonitoringService to:
    - Monitor for brute force attacks (wired separately, see auth.py)
    - Track session anomalies
    - Monitor data exfiltration

    Does NOT analyze request bodies for injection attempts — no such
    detection is implemented (CI2-33-13). An earlier version buffered every
    non-GET/HEAD/OPTIONS body under 1MB into memory for exactly that purpose
    and never read it back out; the buffering was removed since it did
    nothing but add per-request memory copying on every login/password-change
    POST.
    """

    # Export endpoints for data exfiltration monitoring. None of the
    # original four entries matched a real route (Codex, PR #1917) — this
    # set is every non-parameterized GET/POST route in app/api/v1 whose path
    # contains "export". Parameterized export routes cannot equal a fixed
    # string, so they are listed as templates in EXPORT_ENDPOINT_TEMPLATES
    # and matched by pattern (SEC2-28-7). TestExportEndpointsCoverage pins
    # both against the live route table.
    EXPORT_ENDPOINTS = {
        "/api/v1/admin-hours/entries/export",
        "/api/v1/analytics/export",
        "/api/v1/compliance/annual-report/export",
        "/api/v1/equipment-checks/reports/export/csv",
        "/api/v1/equipment-checks/reports/export/pdf",
        "/api/v1/errors/export",
        "/api/v1/evaluations/export",
        "/api/v1/evaluations/export-pdfs",
        "/api/v1/finance/export/advance-accounts",
        "/api/v1/finance/export/chart-of-accounts",
        "/api/v1/finance/export/dues-accounts",
        "/api/v1/finance/export/logs",
        "/api/v1/finance/export/mappings",
        "/api/v1/finance/export/readiness",
        "/api/v1/finance/export/transactions",
        "/api/v1/inventory/items/export",
        "/api/v1/inventory/nfc-tags/export",
        "/api/v1/inventory/not-seen/export",
        "/api/v1/medical-supplies/items/export",
        "/api/v1/medical-supplies/lots/export",
        "/api/v1/meetings/waiver-requests/report/export",
        "/api/v1/nfc-tags/taps/export",
        "/api/v1/organization/template/export",
        "/api/v1/reports/export",
        "/api/v1/reports/export/google-sheets",
        "/api/v1/security/audit-log/export",
        "/api/v1/security/audit-log/export/file",
        "/api/v1/store/orders/export",
        "/api/v1/training/module-config/my-training/export",
        "/api/v1/training/reports/export",
        "/api/v1/training/skills-testing/tests/export/csv",
        "/api/v1/training/waivers/requests/report/export",
        "/api/v1/users/leave-requests/export",
        "/api/v1/users/me/data-export",
    }
    # /events/{event_id}/rsvps/export-record returns no body: the roster file
    # is built in the browser from data already loaded, and this call is the
    # only trace the server gets of it. Listing it here puts that download in
    # the same export log as the ones the server streams, at 0 bytes.
    EXPORT_ENDPOINT_TEMPLATES = (
        "/api/v1/events/{event_id}/rsvps/export-record",
        "/api/v1/finance/export/logs/{log_id}/imported",
        "/api/v1/history/articles/{article_id}/export",
        "/api/v1/links/{link_id}/clicks/export",
        "/api/v1/training/programs/programs/{program_id}/export",
    )
    _EXPORT_PATTERNS = tuple(
        _route_template_pattern(t) for t in EXPORT_ENDPOINT_TEMPLATES
    )

    @classmethod
    def is_export_endpoint(cls, path: str) -> bool:
        return path in cls.EXPORT_ENDPOINTS or any(
            pattern.fullmatch(path) for pattern in cls._EXPORT_PATTERNS
        )

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Process request through security monitoring."""
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        from loguru import logger

        request = Request(scope)
        client_ip = get_client_ip(request)
        user_agent = get_user_agent(request)
        path: str = scope.get("path", "")

        # The authenticated user isn't known yet at this point in the ASGI
        # chain: get_current_user (which sets request.state.authenticated_user)
        # is a route dependency that only runs inside self.app() below, not
        # before it. Re-read it after self.app() returns, once it exists —
        # reading it here (as this code previously did, and under the wrong
        # attribute name "user") meant it was always None, silently
        # disabling both the session-hijack and data-exfiltration monitoring
        # below.
        user_id = None
        sign_in = None

        # The fallback identity of this sign-in, used only when the route
        # authenticated without get_current_user recording its session row
        # (read below, after self.app()). It changes at every token renewal.
        # Derived from the same credential get_current_user authenticates
        # with, in the same cookie-then-header order, and hashed so the raw
        # token never lands in memory or logs. X-Session-ID is not usable:
        # only onboarding sends it (Codex, PR #1917).
        started_at = datetime.now(timezone.utc)
        raw_token = request.cookies.get("access_token")
        if not raw_token:
            auth_header = request.headers.get("authorization", "")
            scheme, _, bearer_token = auth_header.partition(" ")
            if scheme.lower() == "bearer" and bearer_token:
                raw_token = bearer_token
        session_id = (
            hashlib.sha256(raw_token.encode()).hexdigest() if raw_token else None
        )

        # Track response status and the bytes actually sent for exfiltration
        # monitoring. Counted from the body messages rather than read from a
        # Content-Length header: StreamingResponse never sets one, and most
        # export routes return one, so a header-gated check never saw them
        # (SEC2-28-7). Counting is a running integer — nothing is buffered.
        response_status = 0
        response_bytes = 0

        async def send_with_monitoring(message: Message) -> None:
            nonlocal response_status, response_bytes
            if message["type"] == "http.response.start":
                response_status = message.get("status", 0)
            elif message["type"] == "http.response.body":
                response_bytes += len(message.get("body", b"") or b"")
            await send(message)

        await self.app(scope, receive, send_with_monitoring)

        # Now that route dependencies have run, request.state.authenticated_user
        # is populated for an authenticated request — read it here rather than
        # before self.app(), where it never exists.
        try:
            if hasattr(request, "state") and hasattr(
                request.state, "authenticated_user"
            ):
                user_id = str(request.state.authenticated_user.id)
                sign_in = getattr(request.state, "sign_in", None)
        except Exception:
            pass

        # Check for session hijacking on authenticated requests. Detection
        # only — never gates the response, so running it after rather than
        # before is a pure availability fix, not a behavior change.
        if sign_in is not None:
            session_id = sign_in.id
        if user_id and session_id and client_ip:
            try:
                from app.core.database import async_session_factory
                from app.services.security_monitoring import security_monitor

                async with async_session_factory() as db:
                    alert = await security_monitor.detect_session_hijack(
                        db=db,
                        session_id=session_id,
                        current_ip=client_ip,
                        user_agent=user_agent or "",
                        user_id=user_id,
                        sign_in_ip=sign_in.ip_address if sign_in else None,
                        sign_in_user_agent=sign_in.user_agent if sign_in else None,
                        observed_at=started_at,
                    )
                    # This is a bare AsyncSession context manager, not the
                    # get_session() request dependency — nothing else commits
                    # it, so the audit-log row and persisted alert
                    # detect_session_hijack writes were rolled back on scope
                    # exit until this call was added (Codex, PR #1917).
                    await db.commit()
                    if alert:
                        logger.critical(f"Session hijack detected: {alert.description}")
            except Exception as e:
                logger.debug(f"Session monitoring error: {e}")

        # Record and monitor every completed export (post-response). The audit
        # row is the export log GET /security/download-activity reads: who, which route,
        # how many bytes, from where. Deliberately not the query string —
        # filters and searches there can name members — and never the body.
        if user_id and 200 <= response_status < 300 and self.is_export_endpoint(path):
            try:
                from app.core.audit import log_audit_event
                from app.core.constants import AUDIT_EVENT_DATA_EXPORT
                from app.core.database import async_session_factory
                from app.services.security_monitoring import security_monitor

                async with async_session_factory() as db:
                    await log_audit_event(
                        db=db,
                        event_type=AUDIT_EVENT_DATA_EXPORT,
                        event_category="security",
                        severity="info",
                        event_data={
                            "endpoint": path,
                            "method": scope.get("method", ""),
                            "bytes": response_bytes,
                        },
                        user_id=user_id,
                        ip_address=client_ip,
                    )
                    await security_monitor.detect_data_exfiltration(
                        db=db,
                        user_id=user_id,
                        data_size_bytes=response_bytes,
                        endpoint=path,
                        ip_address=client_ip,
                    )
                    # Same bare-session gap as the hijack check above:
                    # nothing else commits this session (Codex, PR #1917).
                    await db.commit()
            except Exception as e:
                logger.debug(f"Data exfiltration monitoring error: {e}")


# ============================================
# Periodic Security Check Task
# ============================================
