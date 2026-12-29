/**
 * Authentication Store
 *
 * Manages authentication state using Zustand.
 *
 * SEC: Auth tokens are stored exclusively in httpOnly cookies set by the
 * backend. We never store access_token or refresh_token in localStorage.
 * A lightweight `has_session` flag tells loadUser whether to attempt an
 * API call on page refresh. Legacy localStorage tokens (from older
 * versions) are cleaned up automatically.
 */

import { create } from 'zustand';
import { toast } from 'react-hot-toast';
import { authService } from '../services/api';
import { stationDeviceService } from '../modules/stations/services/stationScreenApi';
import { markLoginComplete, clearTempAccessToken } from '../services/apiClient';
import { setPasswordChangePending } from '../services/passwordChangeGate';
import type { CurrentUser, LoginCredentials, RegisterData } from '../types/auth';
import type { PasskeyAssertion } from '../utils/passkeys';
import { toAppError, getErrorMessage } from '../utils/errorHandling';
import { clearCache } from '../utils/apiCache';
import { clearInFlight } from '../utils/inFlight';
import { releaseDevicePushSubscription, resyncDevicePushSubscription } from '../utils/devicePushSubscription';
import { purgeLocalMemberData, releaseHeldWorkFor } from '../utils/purgeLocalMemberData';
import { allowDraftSaves, blockDraftSaves } from '../utils/shiftReportDrafts';
import type { PurgeOptions, PurgeResult } from '../utils/purgeLocalMemberData';
import { clearQueuedReports } from '../services/errorReporting';
import { BACKGROUND_REQUEST_CONFIG, setUnattended } from '../utils/backgroundRequest';
import { SESSION_CHECK_BUSY_WAIT_MS } from '../constants/config';
import { invalidateRanksCache } from '../hooks/ranksCache';
// Safe to import here: the scheduling store reaches only the API services and
// shared utils, none of which import this store, so there is no cycle.
import { useSchedulingStore } from '../modules/scheduling/store/schedulingStore';
import { runSessionResets } from '../utils/sessionReset';
import { useNotificationCountStore } from '../hooks/useNotificationCount';

/** Number of failed attempts before client-side lockout kicks in. */
const LOGIN_LOCKOUT_THRESHOLD = 5;

/** Base delay in ms for exponential backoff (doubles each attempt beyond threshold). */
const LOGIN_BACKOFF_BASE_MS = 2_000;

/** Maximum client-side lockout duration in ms (5 minutes). */
const LOGIN_MAX_LOCKOUT_MS = 5 * 60 * 1_000;

/** sessionStorage key for persisting lockout state across page refreshes. */
const LOCKOUT_STORAGE_KEY = 'login_lockout';

/** Max time (ms) to wait for Set-Cookie headers to be processed after login. */
const COOKIE_SETTLE_MAX_MS = 500;

/** Polling interval (ms) when waiting for login cookies to settle. */
const COOKIE_SETTLE_POLL_MS = 25;

/**
 * Read the csrf_token cookie value (the only login cookie readable by JS).
 * Returns null if the cookie is absent.
 */
function getCsrfCookie(): string | null {
  const match = document.cookie.match(/(?:^|; )csrf_token=([^;]*)/);
  // Match apiClient.ts's cookie reader exactly (FE-7) — decodeURIComponent
  // is idempotent on already-plain values, so this changes nothing for the
  // current token alphabet and only closes the gap for a future one.
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

/**
 * Wait until the browser has processed the Set-Cookie headers from the
 * login response.  The login endpoint sets three cookies — httpOnly
 * `access_token`, httpOnly `refresh_token`, and JS-readable `csrf_token`.
 * We poll for a *change* in the csrf_token value (which is regenerated
 * on every login) to confirm all three have been stored.  Under normal
 * conditions the cookies are available synchronously and this returns
 * immediately; the polling is a safety net for environments where
 * response headers travel through middleware/proxy layers that introduce
 * a brief delay.
 */
async function waitForLoginCookies(csrfBefore: string | null): Promise<void> {
  for (let elapsed = 0; elapsed < COOKIE_SETTLE_MAX_MS; elapsed += COOKIE_SETTLE_POLL_MS) {
    const csrfNow = getCsrfCookie();
    // New cookie appeared (fresh session) or value changed (re-login)
    if (csrfNow && csrfNow !== csrfBefore) return;
    await new Promise((r) => setTimeout(r, COOKIE_SETTLE_POLL_MS));
  }
  // Timed out — proceed anyway; dashboard calls may still succeed
  // if the httpOnly cookies were stored independently of the csrf one.
}

/**
 * One account's failed sign-ins in this tab.
 *
 * Kept per account, not per tab (workflow review W02-8; owner decision
 * 2026-11-05): a station computer is shared, and one member's mistyped
 * passwords must not hold the next member at the sign-in screen. The server
 * counts the same way (per account at an address, `rate_limit_login`).
 */
export interface LoginLockout {
  attempts: number;
  lockedUntil: number | null; // epoch ms
}

/** Accounts remembered per tab; the oldest is dropped past this (CLAUDE.md #9). */
const MAX_LOCKOUT_ACCOUNTS = 20;

/** The key an account's attempts are counted under: the name as the server folds it. */
export const loginAccountKey = (username: string): string => username.trim().toLowerCase();

/** When the account typed may next try, or null if it may try now. */
export function lockedUntilFor(lockouts: Record<string, LoginLockout>, username: string): number | null {
  const until = lockouts[loginAccountKey(username)]?.lockedUntil ?? null;
  return until !== null && Date.now() < until ? until : null;
}

/** Read lockout state from sessionStorage (survives page refresh, cleared on tab close). */
function loadLockoutState(): Record<string, LoginLockout> {
  try {
    const raw = sessionStorage.getItem(LOCKOUT_STORAGE_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return {};
    // The per-tab shape ({ loginAttempts, lockedUntil }) written before W02-8
    // has no `accounts` and names nobody, so it is dropped.
    const accounts = (parsed as Record<string, unknown>).accounts;
    if (typeof accounts !== 'object' || accounts === null) return {};
    const out: Record<string, LoginLockout> = {};
    for (const [key, value] of Object.entries(accounts as Record<string, unknown>)) {
      if (typeof value !== 'object' || value === null) continue;
      const entry = value as Record<string, unknown>;
      const attempts = typeof entry.attempts === 'number' ? entry.attempts : 0;
      const until = typeof entry.lockedUntil === 'number' ? entry.lockedUntil : null;
      // An expired lock starts the account afresh, as a reload always has.
      if (until !== null && Date.now() >= until) continue;
      if (attempts > 0 || until !== null) out[key] = { attempts, lockedUntil: until };
    }
    return out;
  } catch {
    return {};
  }
}

/** Persist lockout state to sessionStorage. */
function saveLockoutState(lockouts: Record<string, LoginLockout>): void {
  try {
    if (Object.keys(lockouts).length === 0) {
      sessionStorage.removeItem(LOCKOUT_STORAGE_KEY);
    } else {
      sessionStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify({ accounts: lockouts }));
    }
  } catch {
    // sessionStorage unavailable (e.g. private browsing quota exceeded) — ignore
  }
}

/** The lockouts with one account's entry replaced, or removed when `entry` is null. */
function withLockout(
  lockouts: Record<string, LoginLockout>,
  key: string,
  entry: LoginLockout | null
): Record<string, LoginLockout> {
  const next = { ...lockouts };
  delete next[key];
  if (entry) {
    next[key] = entry;
    const keys = Object.keys(next);
    for (const stale of keys.slice(0, Math.max(0, keys.length - MAX_LOCKOUT_ACCOUNTS))) {
      delete next[stale];
    }
  }
  return next;
}

/**
 * The member whose offline work is currently sitting on this device.
 *
 * Drafts and the offline queues live in the browser profile, not in the
 * account, and logout is the only thing that clears them. A station computer
 * whose session ended without one — a crash, a closed lid, a battery — keeps
 * the previous member's shift-report drafts and queued equipment checks, and
 * hands them to whoever signs in next, who then syncs them under their own
 * name. Recording the owner turns the sign-in itself into the boundary.
 */
const DEVICE_MEMBER_KEY = 'device_member_id';

const readDeviceMember = (): string | null => {
  try {
    return localStorage.getItem(DEVICE_MEMBER_KEY);
  } catch {
    return null;
  }
};

const writeDeviceMember = (userId: string): void => {
  try {
    localStorage.setItem(DEVICE_MEMBER_KEY, userId);
  } catch {
    // Storage unavailable (private browsing quota). The purge below still
    // runs on every sign-in in that case, which is the safe direction.
  }
};

/**
 * Set for the duration of a sign-in — login, MFA completion, registration —
 * so the claim below can tell one from a page reload of a live session. Both
 * end at the same `set({ isAuthenticated: true })`, and some of them get
 * there via loadUser, so the intent has to be carried rather than passed.
 */
let signInPending = false;

/**
 * Claim this device for `userId`, discarding whatever the previous holder
 * left behind.
 *
 * A sign-in purges unless this device was already recorded as the same
 * member's; a reload purges only when the recorded owner actually changed.
 * The distinction matters exactly once, on the upgrade to this code: an
 * already-signed-in member's data is their own and must survive a refresh,
 * while a device with no recorded owner and someone newly signing in has
 * data of unknown provenance that cannot be handed to them. Nothing is
 * surfaced to the member here — the discarded work belongs to the person who
 * left, not to the one reading the screen.
 */
/**
 * Declare that the session about to be loaded is a sign-in, not a reload.
 *
 * The OAuth callback cannot set the flag the way the password paths do: the
 * provider redirect is a full page load, so this module is re-initialised and
 * anything set before leaving is gone. Landing on the callback route with a
 * provider's response *is* the sign-in, so that page says so here before
 * calling loadUser. Without it the claim below reads a fresh OAuth sign-in as
 * a page refresh, and on a device with no recorded owner — every device, the
 * first time this ships — it hands the previous member's drafts and queued
 * submissions to whoever signs in next.
 */
export const markSignInPending = (): void => {
  signInPending = true;
};

/**
 * SEC: an error notice stays on screen until it is closed, and some name
 * other members (an election package's failed recipients, members an import
 * skipped). The toaster sits above the router, so a notice left open would
 * still be there for the next member to sign in on a shared station computer.
 * Removed, not dismissed: a dismissed notice lingers through its exit
 * animation.
 */
/**
 * The member this tab's open notices were raised for. Kept per tab, not read
 * from the device record in localStorage: another tab signing in as someone
 * else rewrites that record first, so this tab's next loadUser would find it
 * already matching the new member and keep the old member's notices.
 */
let noticesBelongTo: string | null = null;

const removeOpenNotices = (): void => {
  toast.remove();
  noticesBelongTo = null;
};

const claimDeviceForMember = async (userId: string | undefined): Promise<void> => {
  if (!userId) return;
  const fresh = signInPending;
  signInPending = false;
  const previous = readDeviceMember();
  if (previous !== userId && (fresh || previous !== null)) {
    await purgeLocalMemberData();
    // The push subscription is the browser's, and the server delivers to it
    // by whoever registered it — so without this the previous member's
    // notifications keep reaching this device. Signing out releases it too;
    // this covers a session that ended without one.
    await releaseDevicePushSubscription();
  } else if (fresh) {
    void resyncDevicePushSubscription();
  }
  // A refresh of the member this tab already shows is not a boundary, and their
  // page stays mounted through it: clearing the stores would empty that page (an
  // evaluation in progress, say) with nothing to load it again. `previous` alone
  // cannot tell, as another tab may have rewritten it.
  const sameMemberRefresh = !fresh && previous === userId && useAuthStore.getState().user?.id === userId;
  // SEC: every sign-in runs through here — password, MFA, registration and
  // the OAuth callback — which is the only place that covers the boundary
  // logout misses. A session that expires and is replaced by another member
  // signing in never calls logout(), so without this the scheduling store
  // keeps `settingsLoaded` true and the new member reads the previous
  // department's call types, signup window, roster and templates. Costs a
  // refetch when the member is unchanged, which is what a page load does
  // anyway.
  let resetFailure: { error: unknown } | null = null;
  if (!sameMemberRefresh) {
    useSchedulingStore.getState().resetSettings();
    // Held until the device is fully claimed: thrown here, it would leave the
    // previous member's badge, notices and device record in place.
    try {
      runSessionResets();
    } catch (error: unknown) {
      resetFailure = { error };
    }
    // The unread badge too: logout clears it, and this boundary is the one
    // logout misses, where the new member's first poll failing would leave the
    // previous member's count on screen.
    useNotificationCountStore.getState().clear();
  }
  // Only at a sign-in or a change of member: loadUser also runs this to
  // refresh the member already signed in (after a profile save, say), and
  // that must not take the notice the save just raised.
  if (fresh || previous !== userId || noticesBelongTo !== userId) removeOpenNotices();
  noticesBelongTo = userId;
  // After the purge, which keeps each examiner's unsent skills evaluations:
  // the member signing in gets their own back, and none of anyone else's.
  await releaseHeldWorkFor(userId);
  writeDeviceMember(userId);
  if (resetFailure) throw resetFailure.error;
};

export type SessionCheckBlock = 'no-signal' | 'server' | 'busy';

/**
 * Why a failed sign-in check says nothing about the session, or null when the
 * server refused it. Any other 4xx is an answer and will not change on retry.
 */
function sessionCheckBlockFor(status: number | undefined): SessionCheckBlock | null {
  if (status === undefined) return 'no-signal';
  if (status === 429) return 'busy';
  return status >= 500 || status === 408 ? 'server' : null;
}

interface AuthState {
  user: CurrentUser | null;
  isAuthenticated: boolean;
  isLoading: boolean;
  error: string | null;

  /**
   * Set when the startup sign-in check got no usable answer, so the session is
   * neither confirmed nor refused: `no-signal` when nothing answered, `server`
   * when the server answered with a fault, `busy` when it is limiting requests.
   * With nobody loaded, `ProtectedRoute` shows `NoSignalScreen`; a member
   * already on screen keeps their page. `useSessionCheckRetry` checks again in
   * both cases. Left set while a retry is running.
   */
  sessionCheckBlocked: SessionCheckBlock | null;
  /** Epoch ms before which the check must not run again: a rate limit counts refused requests too. */
  sessionCheckRetryAt: number;
  /**
   * When a person last asked for the check that got no answer (epoch ms), kept
   * once a background check opens the app: `useIdleTimer` counts from here, so
   * an app that opened with nobody there still signs out on time.
   */
  unattendedSince: number | null;

  // Brute-force tracking (client-side defense-in-depth), per account typed
  loginLockouts: Record<string, LoginLockout>;

  // MFA challenge state (set when login returns mfa_required)
  mfaRequired: boolean;
  mfaToken: string | null;

  /**
   * Set when logout discarded unsent offline work (see
   * purgeLocalMemberData). The login page surfaces it once so the member
   * learns their queued items were dropped rather than silently losing
   * them. Null when the last logout discarded nothing.
   */
  lastLogoutPurge: PurgeResult | null;

  /**
   * True when Sign Out ended the session in this browser but the server never
   * confirmed it (FE3-34-2). The httpOnly cookies are cleared only by a
   * successful `POST /auth/logout`, so until one succeeds the previous
   * member's session is still live; `SignOutUnconfirmedNotice` blocks the
   * screen while this holds.
   */
  signOutUnconfirmed: boolean;

  // Actions
  login: (credentials: LoginCredentials) => Promise<void>;
  completeMfaLogin: (code?: string, recoveryCode?: string, passkeyCredential?: PasskeyAssertion) => Promise<void>;
  cancelMfa: () => void;
  /**
   * Sign this screen in as the member who approved it on their phone, once
   * the station's status says somebody has. Resolves to the page an idle
   * sign-out interrupted, or null.
   */
  openStation: () => Promise<string | null>;
  register: (data: RegisterData) => Promise<void>;
  /**
   * Sign out. `automatic` is for a sign-out nobody asked for (the idle
   * timeout, the session cap): it keeps the member's unsent skills
   * evaluations on the device for them, where an interactive Sign Out —
   * which warned and asked first — deletes them. Resolves to what the
   * sign-out discarded, or null when that was nothing.
   */
  logout: (options?: { automatic?: boolean }) => Promise<PurgeResult | null>;
  /** Ask the server again to end a session it has not confirmed ending. */
  retrySignOut: () => Promise<void>;
  /**
   * Everything `logout` does in this browser, without asking the server to
   * end the session. For when the server has already ended it — a password
   * change revokes every session — so the sign-out request would only 401,
   * and the refresh interceptor would answer that with a hard redirect that
   * drops whatever the caller wanted to say on the sign-in screen.
   */
  endSessionLocally: (options?: PurgeOptions) => Promise<PurgeResult | null>;
  /**
   * `background` is for a check nobody asked for (`useSessionCheckRetry`): it
   * does not count as activity, so it cannot hold an unattended session open.
   */
  loadUser: (options?: { background?: boolean }) => Promise<void>;
  clearError: () => void;
  clearLogoutPurgeNotice: () => void;
  checkPermission: (permission: string) => boolean;
  hasRole: (role: string) => boolean;
  hasPosition: (position: string) => boolean;
  /**
   * Reflect a saved bottom-bar choice on the signed-in user, so the bar
   * changes as soon as the save succeeds rather than on the next /auth/me.
   */
  setBottomNavSlots: (slots: string[] | null) => void;
}

const initialLockouts = loadLockoutState();

/**
 * Survives a reload: the store is in memory, and a refreshed tab would
 * otherwise show the login screen over a session that is still live.
 */
const SIGN_OUT_UNCONFIRMED_KEY = 'sign_out_unconfirmed';

function setSignOutUnconfirmedFlag(unconfirmed: boolean): void {
  if (unconfirmed) localStorage.setItem(SIGN_OUT_UNCONFIRMED_KEY, '1');
  else localStorage.removeItem(SIGN_OUT_UNCONFIRMED_KEY);
}

/** Pauses between sign-out attempts: three tries over about two seconds. */
export const SIGN_OUT_RETRY_DELAYS_MS = [500, 1500] as const;

/**
 * Whether the server confirmed the session is over.
 *
 * A 401 counts as confirmed: the server holds no live session for these
 * cookies, which is the state sign-out is trying to reach. Anything else that
 * fails — a dropped connection, a 5xx, the endpoint's own 400 when it could
 * not delete the session row — is retried, then reported as unconfirmed.
 */
async function confirmServerSignOut(automatic = false): Promise<boolean> {
  for (let attempt = 0; ; attempt++) {
    try {
      await (automatic ? authService.logout({ automatic }) : authService.logout());
      return true;
    } catch (err: unknown) {
      if (toAppError(err).status === 401) return true;
      const delay = SIGN_OUT_RETRY_DELAYS_MS[attempt];
      if (delay === undefined) return false;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  isAuthenticated: false,
  isLoading: false,
  error: null,
  sessionCheckBlocked: null,
  sessionCheckRetryAt: 0,
  unattendedSince: null,
  loginLockouts: initialLockouts,
  mfaRequired: false,
  mfaToken: null,
  lastLogoutPurge: null,
  signOutUnconfirmed: localStorage.getItem(SIGN_OUT_UNCONFIRMED_KEY) === '1',

  login: async (credentials: LoginCredentials) => {
    // Client-side lockout check (defense-in-depth; backend enforces the real limit)
    const accountKey = loginAccountKey(credentials.username);
    const lockedUntil = lockedUntilFor(get().loginLockouts, credentials.username);
    if (lockedUntil) {
      const remainingSec = Math.ceil((lockedUntil - Date.now()) / 1_000);
      set({
        error: `Too many failed attempts. Try again in ${remainingSec} second${remainingSec === 1 ? '' : 's'}.`,
      });
      return;
    }

    set({ isLoading: true, error: null });

    try {
      // Snapshot the csrf_token BEFORE login so we can detect when
      // the new Set-Cookie headers have been processed by the browser.
      const csrfBefore = getCsrfCookie();

      const loginResponse = await authService.login(credentials);

      // MFA-enabled accounts get no session yet — surface the challenge so the
      // login form can collect a second factor (completed via completeMfaLogin).
      if (loginResponse?.mfa_required && loginResponse?.mfa_token) {
        set({
          isLoading: false,
          mfaRequired: true,
          mfaToken: loginResponse.mfa_token,
          loginLockouts: withLockout(get().loginLockouts, accountKey, null),
        });
        saveLockoutState(get().loginLockouts);
        return;
      }

      // SEC: Tokens are stored in httpOnly cookies by the backend response.
      // Only persist a lightweight session flag — never the actual tokens.
      localStorage.setItem('has_session', '1');
      signInPending = true;
      // SEC: Start the new session with a clean cache in case a prior user's
      // session ended without a clean logout (crash/tab-close on a shared tab).
      clearCache();
      clearInFlight();
      invalidateRanksCache();

      // Wait for auth cookies to be stored before navigating to the
      // dashboard.  Without this, the dashboard can fire API calls
      // before the browser has finished processing the Set-Cookie
      // headers from the login response, causing spurious 401s that
      // trigger a refresh cascade and kick the user back to login.
      await waitForLoginCookies(csrfBefore);

      // Tell the 401 interceptor that a login just completed.
      // SEC: Tokens are no longer sent in the response body — auth is
      // handled exclusively via httpOnly cookies set by the backend.
      markLoginComplete();

      // Use user data from the login response if available. This avoids
      // a separate GET /auth/me call which can fail due to a race condition
      // where the browser hasn't processed the Set-Cookie header yet.
      if (loginResponse?.user) {
        const normalizedUser: CurrentUser = {
          ...loginResponse.user,
          positions: loginResponse.user.positions ?? loginResponse.user.roles ?? [],
          rank: loginResponse.user.rank ?? null,
          membership_type: loginResponse.user.membership_type ?? 'member',
          must_change_password: loginResponse.user.must_change_password ?? false,
        };
        // Before the dashboard mounts and starts writing: a sign-in is the
        // account boundary, so the previous holder's offline work goes now.
        await claimDeviceForMember(normalizedUser.id);
        allowDraftSaves();
        set({ user: normalizedUser, isAuthenticated: true, sessionCheckBlocked: null, unattendedSince: null });
      } else {
        await get().loadUser();
      }

      // Reset brute-force counters on successful login
      // Only this account's count: another member's failures in the tab
      // stay theirs.
      set({ isLoading: false, loginLockouts: withLockout(get().loginLockouts, accountKey, null) });
      saveLockoutState(get().loginLockouts);
    } catch (err: unknown) {
      const appError = toAppError(err);

      // Track failed attempts for client-side progressive lockout
      const attempts = (get().loginLockouts[accountKey]?.attempts ?? 0) + 1;
      let newLockedUntil: number | null = null;

      if (attempts >= LOGIN_LOCKOUT_THRESHOLD) {
        const backoffMs = Math.min(
          LOGIN_BACKOFF_BASE_MS * Math.pow(2, attempts - LOGIN_LOCKOUT_THRESHOLD),
          LOGIN_MAX_LOCKOUT_MS
        );
        newLockedUntil = Date.now() + backoffMs;
      }

      // If the backend returned a Retry-After header (429), honour it
      const rawRetryAfter = appError.status === 429 ? appError.details?.retryAfter : undefined;
      const retryAfter =
        typeof rawRetryAfter === 'number'
          ? rawRetryAfter
          : parseInt(typeof rawRetryAfter === 'string' ? rawRetryAfter : '0', 10);
      if (retryAfter > 0) {
        newLockedUntil = Date.now() + retryAfter * 1_000;
      }

      const loginLockouts = withLockout(get().loginLockouts, accountKey, {
        attempts,
        lockedUntil: newLockedUntil,
      });
      saveLockoutState(loginLockouts);
      set({
        isLoading: false,
        loginLockouts,
        error: getErrorMessage(err, 'Sign-in failed. Try again.'),
      });
      throw Object.assign(new Error(appError.message), appError);
    }
  },

  completeMfaLogin: async (code?: string, recoveryCode?: string, passkeyCredential?: PasskeyAssertion) => {
    const { mfaToken } = get();
    if (!mfaToken) {
      set({ error: 'Your sign-in expired. Sign in again.', mfaRequired: false });
      return;
    }
    set({ isLoading: true, error: null });
    try {
      const csrfBefore = getCsrfCookie();
      const resp = await authService.mfaLogin({
        temp_token: mfaToken,
        ...(code ? { code } : {}),
        ...(recoveryCode ? { recovery_code: recoveryCode } : {}),
        ...(passkeyCredential ? { passkey_credential: passkeyCredential } : {}),
      });
      localStorage.setItem('has_session', '1');
      signInPending = true;
      clearCache(); // SEC: fresh session starts with a clean cache
      clearInFlight();
      invalidateRanksCache();
      await waitForLoginCookies(csrfBefore);
      markLoginComplete();
      if (resp?.user) {
        const normalizedUser: CurrentUser = {
          ...resp.user,
          positions: resp.user.positions ?? resp.user.roles ?? [],
          rank: resp.user.rank ?? null,
          membership_type: resp.user.membership_type ?? 'member',
          must_change_password: resp.user.must_change_password ?? false,
        };
        await claimDeviceForMember(normalizedUser.id);
        allowDraftSaves();
        set({ user: normalizedUser, isAuthenticated: true, sessionCheckBlocked: null, unattendedSince: null });
      } else {
        await get().loadUser();
      }
      set({ isLoading: false, mfaRequired: false, mfaToken: null });
    } catch (err: unknown) {
      const appError = toAppError(err);
      set({ isLoading: false, error: getErrorMessage(err, 'Verification failed. Try again.') });
      throw Object.assign(new Error(appError.message), appError);
    }
  },

  cancelMfa: () => set({ mfaRequired: false, mfaToken: null, error: null, isLoading: false }),

  openStation: async () => {
    const csrfBefore = getCsrfCookie();
    const { user, return_path } = await stationDeviceService.open();
    localStorage.setItem('has_session', '1');
    signInPending = true;
    clearCache(); // SEC: fresh session starts with a clean cache
    clearInFlight();
    invalidateRanksCache();
    await waitForLoginCookies(csrfBefore);
    markLoginComplete();
    await claimDeviceForMember(user.id);
    allowDraftSaves();
    set({ user, isAuthenticated: true, isLoading: false, sessionCheckBlocked: null, unattendedSince: null });
    return return_path;
  },

  register: async (data: RegisterData) => {
    set({ isLoading: true, error: null });

    try {
      await authService.register(data);

      // SEC: Tokens are stored in httpOnly cookies by the backend response.
      localStorage.setItem('has_session', '1');
      signInPending = true;
      clearCache(); // SEC: fresh session starts with a clean cache
      clearInFlight();
      invalidateRanksCache();

      await get().loadUser();

      set({ isLoading: false });
    } catch (err: unknown) {
      const appError = toAppError(err);
      set({
        isLoading: false,
        error: getErrorMessage(err, 'Registration failed. Please try again.'),
      });
      throw Object.assign(new Error(appError.message), appError);
    }
  },

  logout: async (options) => {
    // Read before the session is torn down: only an interactive sign-out names
    // the examiner whose unsent evaluations the warning said would go.
    const discardSkillsFor = options?.automatic ? null : (get().user?.id ?? null);
    // Disable draft autosave before waiting on either the logout request or
    // the asynchronous device purge. The form remains mounted during both.
    blockDraftSaves();
    localStorage.removeItem('has_session');
    // The server clears the auth cookies only on a successful logout, so a
    // failure here leaves the session live behind a login screen. Retried a
    // few times; if it still cannot be confirmed, the local session is torn
    // down anyway and the screen says so rather than pretending it is over.
    const confirmed = await confirmServerSignOut(options?.automatic);
    const purge = await get().endSessionLocally({ discardSkillsFor });
    setSignOutUnconfirmedFlag(!confirmed);
    set({ signOutUnconfirmed: !confirmed });
    return purge;
  },

  retrySignOut: async () => {
    if (await confirmServerSignOut()) {
      setSignOutUnconfirmedFlag(false);
      set({ signOutUnconfirmed: false });
    }
  },

  endSessionLocally: async (options) => {
    localStorage.removeItem('has_session');
    // SEC: Clear session flag, temporary in-memory token, and any
    // legacy token remnants from localStorage
    clearTempAccessToken();
    // SEC: Purge the in-memory API cache UNCONDITIONALLY here (not only inside
    // authService.logout, which is skipped when the logout POST throws — the
    // common case on a shared terminal with an already-expired session). The
    // cache key carries no user identity, so a stale entry would otherwise be
    // served to the next user who logs in on the same tab without a reload.
    clearCache();
    clearInFlight();
    invalidateRanksCache();
    clearQueuedReports();
    // SEC: the scheduling store holds department-wide values (call types,
    // signup window, feature toggles, roster, templates, apparatus) behind
    // once-per-session loaded flags. Like the caches above it is keyed by
    // nothing user-specific, so on a shared terminal the next member —
    // possibly from another department — read the previous one's until the
    // tab was reloaded. `claimDeviceForMember` covers the sign-in side.
    useSchedulingStore.getState().resetSettings();
    // Stores holding the member's own records (the admin-hours summary,
    // entries and rejection reasons), which the next member on a shared
    // terminal would otherwise see until their own loads replaced them.
    // A reset that throws must not stop the teardown below and strand the
    // member signed in; its failure is rethrown once they are signed out.
    let resetFailure: { error: unknown } | null = null;
    try {
      runSessionResets();
    } catch (error: unknown) {
      resetFailure = { error };
    }
    // The unread badge is the signing-out member's; the next member's first
    // poll may fail, and the poller keeps the last count when it does.
    useNotificationCountStore.getState().clear();
    removeOpenNotices();
    localStorage.removeItem('access_token');
    localStorage.removeItem('refresh_token');
    // SEC (FE-6/FE-7): shift-report drafts (localStorage) and the offline
    // queues (IndexedDB, including photo blobs) are scoped to the browser
    // profile, not the member — on a shared station computer they would
    // otherwise be readable by whoever signs in next. Awaited so the purge
    // completes before the session is torn down, and non-throwing by
    // construction so it can never strand a member signed in.
    const purge = await purgeLocalMemberData(options);
    // The subscription is this browser's, so it kept showing the member's
    // alerts on a shared station's lock screen after they had left (NOTIF2-16,
    // owner decision 2026-12-16). They turn push on again after signing in.
    await releaseDevicePushSubscription();
    if (purge.unsyncedDiscarded > 0) {
      set({ lastLogoutPurge: purge });
    }
    set({
      user: null,
      isAuthenticated: false,
      error: null,
      sessionCheckBlocked: null,
      unattendedSince: null,
    });
    if (resetFailure) throw resetFailure.error;
    return purge.unsyncedDiscarded > 0 ? purge : null;
  },

  loadUser: async (options) => {
    const background = options?.background === true;
    const askedAt = Date.now();
    // SEC: We no longer store tokens in localStorage. The httpOnly cookie
    // is the sole auth credential. Check for a lightweight session flag
    // to decide whether to attempt an API call on page load.
    const hasSession = localStorage.getItem('has_session');

    // Clean up legacy tokens from older versions that stored them in localStorage
    const legacyToken = localStorage.getItem('access_token');
    if (legacyToken) {
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      // Legacy tokens imply there may be an active httpOnly cookie session
      localStorage.setItem('has_session', '1');
    }

    if (!hasSession && !legacyToken) {
      set({ user: null, isAuthenticated: false, isLoading: false, sessionCheckBlocked: null });
      return;
    }

    set({ isLoading: true });

    try {
      const user = await (background
        ? authService.getCurrentUser(BACKGROUND_REQUEST_CONFIG)
        : authService.getCurrentUser());
      // Ensure new taxonomy fields have safe defaults for backward compatibility
      const normalizedUser: CurrentUser = {
        ...user,
        positions: user.positions ?? user.roles ?? [],
        rank: user.rank ?? null,
        membership_type: user.membership_type ?? 'member',
        must_change_password: user.must_change_password ?? false,
      };
      // Reached by a page reload and by the sign-in paths that resolve the
      // member through /auth/me; signInPending tells the two apart.
      await claimDeviceForMember(normalizedUser.id);
      allowDraftSaves();
      set({
        user: normalizedUser,
        isAuthenticated: true,
        isLoading: false,
        sessionCheckBlocked: null,
        // A member already on screen has an idle timer running.
        unattendedSince: background && !get().user ? get().unattendedSince : null,
      });
    } catch (err: unknown) {
      // 401/403 are expected when the session has expired or user is not
      // authenticated. Any other error (offline browser, timeout, backend
      // 5xx) is unexpected and does NOT mean the session is actually
      // invalid — purging local member data (offline drafts, equipment-check
      // queues) on a transient failure would silently destroy queued work
      // the member never got a chance to sync, with no loss notice shown.
      const appError = toAppError(err);
      const isConfirmedAuthFailure = appError.status === 401 || appError.status === 403;

      // No answer about the session, so it is kept and checked again later
      // (owner decision 2026-12-26). Two cases still end it: a sign-in, whose
      // own screen reports the failure, and a refresh that failed on the way
      // here, after which handleExpiredSession has already cleared the flag.
      const blocked = sessionCheckBlockFor(appError.status);
      if (blocked && !signInPending && localStorage.getItem('has_session')) {
        console.error('Sign-in check got no answer:', appError.message);
        // A member already on screen stays there: loadUser also runs after a
        // profile save, and a dropped connection must not take their page.
        const retryAfter = appError.details?.retryAfter;
        const wait =
          blocked !== 'busy' ? 0 : typeof retryAfter === 'number' ? retryAfter * 1_000 : SESSION_CHECK_BUSY_WAIT_MS;
        set({
          isLoading: false,
          sessionCheckBlocked: blocked,
          sessionCheckRetryAt: Date.now() + wait,
          ...(background ? {} : { unattendedSince: askedAt }),
        });
        return;
      }

      localStorage.removeItem('has_session');
      localStorage.removeItem('access_token');
      localStorage.removeItem('refresh_token');
      if (isConfirmedAuthFailure) {
        await purgeLocalMemberData();
      }
      set({
        user: null,
        isAuthenticated: false,
        isLoading: false,
        sessionCheckBlocked: null,
      });

      if (!isConfirmedAuthFailure) {
        console.error('loadUser failed with unexpected error:', appError.message);
      }
    }
  },

  clearError: () => {
    set({ error: null });
  },

  clearLogoutPurgeNotice: () => set({ lastLogoutPurge: null }),

  checkPermission: (permission: string) => {
    const { user } = get();
    if (!user?.permissions) return false;
    // Global wildcard "*" grants all permissions (it_manager / System Owner position)
    if (user.permissions.includes('*')) return true;
    // Exact match
    if (user.permissions.includes(permission)) return true;
    // Module wildcard: "settings.*" matches "settings.manage", etc.
    if (permission.includes('.')) {
      const module = permission.split('.')[0] ?? '';
      if (user.permissions.includes(`${module}.*`)) return true;
    }
    return false;
  },

  hasRole: (role: string) => {
    const { user } = get();
    return user?.roles?.includes(role) || user?.positions?.includes(role) || false;
  },

  hasPosition: (position: string) => {
    const { user } = get();
    return user?.positions?.includes(position) || false;
  },

  setBottomNavSlots: (slots: string[] | null) => {
    const { user } = get();
    if (!user) return;
    set({ user: { ...user, bottom_nav_slots: slots } });
  },
}));

// The API clients hold requests the server would refuse while the signed-in
// member must change their password (services/passwordChangeGate.ts). Kept in
// step from here, the one place the signed-in user is set, so a sign-in,
// a refresh of /auth/me and a sign-out all move it.
setPasswordChangePending(!!useAuthStore.getState().user?.must_change_password);
useAuthStore.subscribe((state) => setPasswordChangePending(!!state.user?.must_change_password));

// Subscribed here, ahead of any component, so the first page an unattended app
// opens already sends its requests as background ones.
useAuthStore.subscribe((s) => setUnattended(s.unattendedSince !== null && s.user !== null));
