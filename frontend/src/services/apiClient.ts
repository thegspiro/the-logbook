/**
 * Shared Axios API Client
 *
 * Creates and configures the shared axios instance with:
 * - httpOnly cookie authentication (withCredentials)
 * - CSRF double-submit token on state-changing requests
 * - In-memory stale-while-revalidate GET cache (HIPAA-sensitive endpoints excluded)
 * - 401 → automatic refresh → retry (with shared promise to prevent races)
 * - 503 → exponential backoff retry
 *
 * Service files import `api` from this module to make typed API calls.
 */

import axios, { type AxiosError, type AxiosRequestConfig } from 'axios';
import type { AxiosResponse } from 'axios';
import { API_TIMEOUT_MS } from '../constants/config';
import { clearQueuedReports, reportApiError } from './errorReporting';
import { holdDuringPasswordChange } from './passwordChangeGate';
import { purgeLocalMemberData } from '../utils/purgeLocalMemberData';
import { loginPathReturningTo } from '../utils/postLoginRedirect';
import { isStepUpRequired, requestStepUp } from '../utils/stepUp';
import {
  getCacheKey,
  getCached,
  setCacheIfCurrent,
  cacheWriteToken,
  isCacheWriteToken,
  invalidateAfterMutation,
  isCacheable,
  isRevalidating,
  markRevalidating,
  clearRevalidating,
  clearCache,
} from '../utils/apiCache';
import { decodeBlobErrorBody } from '../utils/decodeBlobErrorBody';

/**
 * `_skipCache` is read by the request interceptor below to bypass the GET
 * cache. Declared here, where it is consumed, so a caller can pass it in a
 * request config without a cast — an undeclared flag has no properties in
 * common with `AxiosRequestConfig` and is rejected outright by TypeScript.
 * Mirrors the `_retry` augmentation in `utils/createApiClient.ts`.
 */
declare module 'axios' {
  export interface AxiosRequestConfig {
    _skipCache?: boolean;
  }
}

export const API_BASE_URL = '/api/v1';

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: API_TIMEOUT_MS,
  withCredentials: true, // Send httpOnly auth cookies with every request
  headers: {
    'Content-Type': 'application/json',
  },
});

// Helper to read a cookie value by name
function getCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

// Request interceptor — httpOnly cookies are sent automatically via
// withCredentials. No tokens are stored in localStorage or sent via
// Authorization header; the browser handles cookie transport.
//
// GET responses are cached in-memory with stale-while-revalidate semantics
// to eliminate redundant fetches when navigating between pages.
api.interceptors.request.use(
  (config) => {
    // First, so a request the server will refuse is not served from or
    // written to the cache either.
    holdDuringPasswordChange(config);
    const method = (config.method || '').toUpperCase();

    // --- GET response cache ---
    // Skip cache for requests explicitly marked (e.g. background revalidation)
    // and for endpoints carrying sensitive/PII data (HIPAA compliance).
    const skipCache = (config as unknown as Record<string, unknown>)._skipCache === true;
    const cacheableGet = method === 'GET' && !!config.url && isCacheable(config.url);

    // SEC: stamped for EVERY cacheable GET, `_skipCache` included. That flag
    // says "do not read from the cache", not "write to it unchecked" -- and a
    // bypassed read is exactly the kind a user-triggered refresh issues, which
    // is the request most likely to still be in flight when they log out. An
    // unstamped response is cached unconditionally by the write below, so
    // leaving the bypass path unstamped defeated the guard for the requests
    // that most needed it.
    if (cacheableGet && config.url) {
      (config as unknown as Record<string, unknown>)._cacheToken = cacheWriteToken(config.url);
    }

    if (cacheableGet && !skipCache && config.url) {
      const key = getCacheKey(config.url, config.params as Record<string, unknown> | undefined);
      const cached = getCached(key);

      if (cached) {
        // Build a synthetic response so the caller receives data immediately
        const syntheticResponse: AxiosResponse = {
          data: cached.data,
          status: 200,
          statusText: 'OK',
          headers: {},
          config,
        };

        // Mark this config so the response interceptor doesn't re-cache stale data
        (config as unknown as Record<string, unknown>)._fromCache = true;

        // Return cached data via adapter override (skips network entirely)
        config.adapter = () => Promise.resolve(syntheticResponse);

        // If stale, trigger a background revalidation for the next caller
        if (!cached.fresh && !isRevalidating(key)) {
          markRevalidating(key);
          // Drop the caller's cancellation from the background request. The
          // revalidation outlives the call that triggered it — the caller has
          // already been handed the cached body and may abort on the next
          // filter change or unmount, which would otherwise cancel the only
          // thing refreshing this entry and leave the stale body cached until
          // it expires.
          //
          // SEC: losing the abort means losing the one thing that stopped this
          // request from outliving a logout, so the write is gated on the cache
          // era instead. Without that, a slow revalidation issued under one
          // member's session could land after clearCache() and be served to
          // whoever signs in next on a shared terminal.
          const { adapter: _adapter, signal: _signal, cancelToken: _cancelToken, ...restConfig } = config;
          const bgConfig = { ...restConfig, _skipCache: true };
          const token = cacheWriteToken(config.url);
          void api
            .request(bgConfig)
            .then((res) => setCacheIfCurrent(key, res.data, token))
            .catch(() => {
              /* background revalidation failure is non-critical */
            })
            .finally(() => clearRevalidating(key));
        }
      }
    }

    // SEC: Auth is handled exclusively via httpOnly cookies (withCredentials).
    // No Authorization header bridge — tokens are never exposed to JS.

    // Double-submit CSRF token for state-changing requests
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const csrf = getCookie('csrf_token');
      if (csrf) {
        config.headers['X-CSRF-Token'] = csrf;
      }
    }
    return config;
  },
  (error: unknown) => {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
);

// Shared refresh promise to prevent concurrent refresh attempts.
// With token rotation (SEC-11), each refresh invalidates the previous
// refresh token.  If multiple 401s fire at the same time and each
// independently tries to refresh, the second attempt looks like a
// replay attack and the backend revokes all sessions.  By sharing a
// single promise, only one refresh request is made and all waiting
// callers receive the same new access token.
//
// IMPORTANT: This promise is shared across the global client AND every
// module-specific axios instance (via performSharedRefresh).  Do not
// create per-instance refresh promises.
let refreshPromise: Promise<void> | null = null;

// Timestamp (epoch ms) of the most recent successful login.  Used by
// the 401 interceptor to distinguish "cookies not yet stored" (just
// logged in) from "session genuinely expired" (needs refresh/logout).
let lastLoginAtMs = 0;

// SEC: Auth tokens are transported exclusively via httpOnly cookies.
// The in-memory token bridge has been removed to prevent XSS token
// exfiltration.  The backend no longer returns tokens in response bodies.

/**
 * Called by the auth store after a successful login.
 * Records the login timestamp for the 401 grace-period logic.
 */
export function markLoginComplete(): void {
  lastLoginAtMs = Date.now();
  // Never attribute reports left by a prior or unauthenticated session to the
  // user who has just signed in on this browser tab.
  clearQueuedReports();
}

/** Clear auth state on logout. */
export function clearTempAccessToken(): void {
  // No-op: tokens are managed exclusively via httpOnly cookies.
  // Kept for backward compatibility with existing imports.
}

/** Clear local state after refresh proves that the browser session has expired. */
export async function handleExpiredSession(): Promise<void> {
  localStorage.removeItem('has_session');
  clearCache();
  // Awaited, not voided: the IndexedDB stores are cleared asynchronously, and
  // the purge sweeps localStorage a second time afterwards to catch a draft an
  // in-flight form recreated during that window. Letting the redirect race it
  // is what leaves the next user of a shared device with the previous member's
  // draft. Every caller already awaits this function.
  await purgeLocalMemberData();
  if (!window.location.pathname.startsWith('/onboarding')) {
    // A full page load carries no router state, so the page goes in the URL
    // for postLoginRedirect to read back (and vet) after sign-in. Without it a
    // member whose session lapsed under a page — most often one who tapped a
    // room's NFC tag on a phone with a stale session — signs in to the
    // dashboard and has to walk back to the door (LOC-37).
    window.location.href = loginPathReturningTo(window.location);
  }
}

/** Mirrors ErrorCode.AUTH_REFRESH_SUPERSEDED in app/core/error_codes.py. */
const REFRESH_SUPERSEDED_CODE = 'LB-AUTH-012';

function isRefreshSuperseded(err: unknown): boolean {
  if (!axios.isAxiosError(err)) return false;
  const data: unknown = err.response?.data;
  return (
    err.response?.status === 409 &&
    typeof data === 'object' &&
    data !== null &&
    (data as { code?: unknown }).code === REFRESH_SUPERSEDED_CODE
  );
}

/**
 * Perform a token refresh, sharing a single in-flight request across
 * all axios instances (global + module-specific).  This prevents
 * concurrent refreshes that trigger the backend's replay detection.
 */
export function performSharedRefresh(): Promise<void> {
  if (!refreshPromise) {
    const csrfToken = getCookie('csrf_token');
    const headers: Record<string, string> = {};
    if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
    // SEC: Refresh tokens are sent exclusively via httpOnly cookies.
    // No token body is needed — the cookie is sent automatically
    // via withCredentials: true.
    refreshPromise = axios
      .post(`${API_BASE_URL}/auth/refresh`, undefined, {
        withCredentials: true,
        headers,
      })
      .then(() => {
        // New tokens are set via httpOnly cookies by the backend.
        // No in-memory token storage needed.
      })
      .catch((err: unknown) => {
        // Another tab refreshed the same session at the same moment and won
        // the rotation. The cookie jar is shared, so it already holds the new
        // tokens: retrying with them is the right outcome, and treating this
        // as an expired session would sign this tab out for nothing.
        if (isRefreshSuperseded(err)) return;
        throw err;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

// A 503 worth retrying is one that says "a dependency is briefly down": the
// database restarting (LB-SYS-002), the generic fallback code, or no code at
// all (a proxy's error page). Any other coded 503 is the server deliberately
// refusing this request — e.g. LB-UPLD-005, the malware scanner not running,
// which sends Retry-After: 60. Retrying that waited 60s + 90s + 135s with the
// caller's spinner still turning and no message, so a request that failed
// instantly looked like it was working. Surface those at once.
const TRANSIENT_503_CODES: ReadonlySet<string> = new Set(['LB-SYS-002', 'LB-API-503']);

function isTransientServiceUnavailable(error: AxiosError): boolean {
  const data: unknown = error.response?.data;
  const code =
    typeof data === 'object' && data !== null && 'code' in data ? (data as { code?: unknown }).code : undefined;
  return typeof code !== 'string' || TRANSIENT_503_CODES.has(code);
}

// Grace period (ms) after login during which 401s are retried directly
// instead of attempting a cookie-based refresh.  This covers the rare
// case where the browser hasn't finished processing Set-Cookie headers.
const POST_LOGIN_GRACE_MS = 2_000;

// Response interceptor to handle caching and token expiration
api.interceptors.response.use(
  (response) => {
    const method = (response.config.method || '').toUpperCase();

    // Cache successful GET responses (skip cache hits and sensitive endpoints)
    if (
      method === 'GET' &&
      response.config.url &&
      isCacheable(response.config.url) &&
      !(response.config as unknown as Record<string, unknown>)._fromCache
    ) {
      const key = getCacheKey(response.config.url, response.config.params as Record<string, unknown> | undefined);
      const token = (response.config as unknown as Record<string, unknown>)._cacheToken;
      // SEC: fail closed. An unstamped response is one we cannot prove was
      // issued in this cache era, and caching it anyway would permit exactly
      // the post-logout and post-mutation writes the stamp exists to stop.
      if (isCacheWriteToken(token)) {
        setCacheIfCurrent(key, response.data, token);
      }
    }

    // Invalidate related cache entries after mutations
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && response.config.url) {
      invalidateAfterMutation(response.config.url);
    }

    return response;
  },
  async (
    error: AxiosError & {
      config: AxiosRequestConfig & {
        _retry?: boolean;
        _retryCount?: number;
        _503retries?: number;
        _stepUpTried?: boolean;
      };
    }
  ) => {
    await decodeBlobErrorBody(error);
    const originalRequest = error.config;

    // A sensitive action needs a recent re-verification. Ask once, then repeat
    // the request; a cancelled prompt surfaces the original 403 to the caller.
    if (isStepUpRequired(error) && !originalRequest._stepUpTried) {
      originalRequest._stepUpTried = true;
      if (await requestStepUp()) return api(originalRequest);
      return Promise.reject(error);
    }

    // 503 Service Unavailable — the backend is up but a dependency (MySQL)
    // is temporarily unreachable.  Retry with exponential backoff instead
    // of failing immediately, which prevents unnecessary logouts during
    // brief database restarts. A 503 the server sent on purpose (see
    // isTransientServiceUnavailable) is not retried.
    if (error.response?.status === 503 && isTransientServiceUnavailable(error)) {
      const retryCount = originalRequest._503retries ?? 0;
      const MAX_503_RETRIES = 3;

      if (retryCount < MAX_503_RETRIES) {
        originalRequest._503retries = retryCount + 1;
        const retryAfter = Number(error.response.headers?.['retry-after']) || 5;
        const delay = retryAfter * 1000 * Math.pow(1.5, retryCount);
        await new Promise((resolve) => setTimeout(resolve, delay));
        return api(originalRequest);
      }
      // All retries exhausted — let it fall through as a normal error
    }

    // Skip refresh for auth endpoints — they return 401 for invalid
    // credentials, not expired tokens.  Attempting a refresh here would
    // trigger the backend's token replay detection and revoke all sessions.
    const requestUrl = originalRequest.url || '';
    const isAuthEndpoint = [
      '/auth/login',
      '/auth/mfa/login',
      // The challenge answers 401 for an expired temp token, mid-MFA, when no
      // session exists to refresh; see the /auth/mfa/login test.
      '/auth/mfa/challenge',
      '/auth/register',
      '/auth/forgot-password',
      '/auth/reset-password',
      '/auth/refresh',
      '/auth/validate-reset-token',
    ].some((ep) => requestUrl.includes(ep));

    // If 401 and we haven't retried yet, try to recover
    if (error.response?.status === 401 && !originalRequest._retry && !isAuthEndpoint) {
      originalRequest._retry = true;

      // --- Post-login grace period ---
      // Right after login the browser may not have stored the
      // Set-Cookie headers yet.  Instead of immediately trying a
      // cookie-based refresh (which would also fail), wait briefly
      // and retry the original request.
      const msSinceLogin = Date.now() - lastLoginAtMs;
      if (lastLoginAtMs > 0 && msSinceLogin < POST_LOGIN_GRACE_MS) {
        const retryCount = originalRequest._retryCount ?? 0;
        const MAX_POST_LOGIN_RETRIES = 3;

        if (retryCount < MAX_POST_LOGIN_RETRIES) {
          originalRequest._retryCount = retryCount + 1;
          originalRequest._retry = false; // allow the next 401 to re-enter
          const delay = 100 * Math.pow(2, retryCount); // 100, 200, 400ms
          await new Promise((resolve) => setTimeout(resolve, delay));
          return api(originalRequest);
        }
        // Exhausted post-login retries — fall through to the normal
        // refresh flow below.
        originalRequest._retry = true;
      }

      try {
        await performSharedRefresh();
        return api(originalRequest);
      } catch (refreshError) {
        // Refresh failed — clear session flag and redirect to login.
        // Not reported to error monitoring: an expired session is routine and
        // logging every one would bury real failures.
        // Skip the hard redirect during onboarding: the onboarding flow
        // manages its own session and auth cookies may not be fully
        // established yet. A hard redirect here would kick the user out
        // of onboarding and lose their progress.
        // SEC: Purge cached responses now. The non-onboarding branch gets a
        // full reload (which clears the in-memory cache), but the onboarding
        // branch skips the redirect — without this, cached data would survive
        // the lost session there.
        await handleExpiredSession();
        return Promise.reject(refreshError instanceof Error ? refreshError : new Error(String(refreshError)));
      }
    }

    // Surface the failure to the Error Monitoring page before handing it to
    // the caller. Callers turn these into toasts and inline messages that only
    // the affected member ever sees; without this an administrator has no
    // record that anything failed. reportApiError filters routine statuses
    // and de-duplicates, so this is safe on every request.
    reportApiError(error);

    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
);

export default api;
