/**
 * HIPAA Session Timeout Hook (§164.312(a)(2)(iii))
 *
 * Monitors user activity and triggers automatic logout after
 * the configured inactivity period (default 15 minutes).
 * Shows a warning toast 60 seconds before timeout.
 *
 * "Activity" is DOM input by default, which misses one real case: an NFC card
 * tapped against a check-in station fires no mouse, key, scroll or touch event
 * at all, so a tablet at a bay door being used constantly looked idle and
 * logged itself out mid-drill. `signalUserActivity()` lets such a surface say
 * a person is demonstrably present.
 *
 * That is deliberately a *reset*, not an exemption. A station with nobody
 * tapping it still times out on schedule, because the control exists for
 * exactly that state — an authenticated session left unattended in a bay,
 * showing the names of everyone who has checked in.
 */

import { useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router';
import toast from 'react-hot-toast';
import { useAuthStore } from '../stores/authStore';
import { clearCache } from '../utils/apiCache';
import type { PurgeResult } from '../utils/purgeLocalMemberData';
import { finishSignOut } from '../utils/signedOutReload';
import { authService } from '../services/api';
import type { SessionSettings } from '../types/auth';
import { saveReturnPoint } from '../modules/stations/services/stationScreenApi';

/**
 * `click` as well as `mousedown`: voice control and some screen readers press a
 * button with a click alone. `wheel` as well as `scroll`: see the handler.
 */
const ACTIVITY_EVENTS = ['mousedown', 'keydown', 'scroll', 'touchstart', 'wheel', 'click'] as const;

/**
 * Event name for input this hook cannot observe directly.
 *
 * A custom event rather than a synthesized `keydown`: a fake key event would
 * also reach every other keyboard listener on the page — including the
 * check-in station's own USB-reader capture, which would read it as part of a
 * card serial.
 */
export const USER_ACTIVITY_EVENT = 'logbook:user-activity';

/**
 * Tell the session timer a person is physically at the device.
 *
 * For input the DOM does not report as an event — currently an NFC tap. Call
 * it only for something a *person* did; calling it on a timer or a poll would
 * turn the session timeout off while pretending it was still on.
 */
export function signalUserActivity(): void {
  if (typeof document === 'undefined') return;
  document.dispatchEvent(new CustomEvent(USER_ACTIVITY_EVENT));
}

/**
 * Event name for "the session's limits just changed" — fired by the kiosk
 * session card after it switches the session, so this hook re-reads the idle
 * timeout and lifetime instead of running on the ones it fetched at sign-in.
 */
export const SESSION_SETTINGS_CHANGED_EVENT = 'logbook:session-settings-changed';

export function signalSessionSettingsChanged(): void {
  if (typeof document === 'undefined') return;
  document.dispatchEvent(new CustomEvent(SESSION_SETTINGS_CHANGED_EVENT));
}

/**
 * When the member last did something in any tab of this browser (epoch ms).
 *
 * Every tab runs its own idle timer but they share one session, so a tab left
 * in the background used to sign the member out of the tab they were typing in.
 */
export const LAST_ACTIVITY_KEY = 'last_activity_at';
/** Input fires many events a second; the other tabs need to hear of it this often. */
const SHARE_ACTIVITY_INTERVAL_MS = 5_000;

function shareActivity(at: number): void {
  try {
    localStorage.setItem(LAST_ACTIVITY_KEY, String(at));
  } catch {
    // Storage unavailable: each tab falls back to timing itself.
  }
}

/** Milliseconds since any tab last shared activity, or Infinity if none has. */
function sinceSharedActivity(): number {
  try {
    const at = Number(localStorage.getItem(LAST_ACTIVITY_KEY));
    const elapsed = Date.now() - at;
    // A time in the future is a clock that was set back, not recent activity.
    return at > 0 && elapsed >= 0 ? elapsed : Infinity;
  } catch {
    return Infinity;
  }
}

/**
 * Idle time already spent when the timer starts: normally none, as opening the
 * app is itself activity. An app that opened by itself when the signal came
 * back counts from when somebody last touched it.
 */
function idleBeforeStart(): number {
  const since = useAuthStore.getState().unattendedSince;
  return !since ? 0 : Math.min(Math.max(Date.now() - since, 0), sinceSharedActivity());
}

const WARNING_SECONDS = 60;
/** How long before the absolute lifetime ends the member is told. */
const CAP_WARNING_MS = 5 * 60 * 1000;
const DEFAULT_TIMEOUT_MINUTES = 15;

/**
 * How often real input is reported to the server.
 *
 * The server ends a session after a stretch with no activity, and counts only
 * requests a person caused (background polls say they are not). Somebody who
 * spends twenty minutes typing a report makes no request at all, so without
 * this the server would log them out and lose the work. One ordinary request
 * every couple of minutes of real input keeps the two timers agreeing. It is
 * kept well inside the timeout: a short timeout shortens it.
 */
const HEARTBEAT_INTERVAL_MS = 2 * 60 * 1000;

/**
 * A shared station: five minutes instead of fifteen, so less warning, and the
 * page is kept for the member to come back to.
 *
 * The heartbeat is short because the server counts from the last request it
 * received, up to one heartbeat before the last touch. The screen signs out
 * that much early, while the session it has to close is still live.
 */
const STATION_WARNING_SECONDS = 30;
const STATION_HEARTBEAT_MS = 10_000;
const STATION_DEFAULT_TIMEOUT_MINUTES = 5;

const atStation = (): boolean => Boolean(useAuthStore.getState().user?.station);

/** Returns a stable function giving the server's idle limit for this session, in ms. */
export function useIdleTimer(): () => number {
  const navigate = useNavigate();
  const logout = useAuthStore((s) => s.logout);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);

  const timeoutRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const warningRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const timeoutMsRef = useRef(DEFAULT_TIMEOUT_MINUTES * 60 * 1000);
  const warningShownRef = useRef(false);
  const settingsFetchedRef = useRef(false);
  const capWarningRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const capEndsAtRef = useRef<string | null | undefined>(undefined);
  const lastHeartbeatRef = useRef(0);
  const lastSharedRef = useRef(0);

  // Keep mutable refs to latest values so resetTimers never needs to change identity
  const logoutRef = useRef(logout);
  const navigateRef = useRef(navigate);
  useEffect(() => {
    logoutRef.current = logout;
  }, [logout]);
  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

  const resetTimersRef = useRef<(idleMs?: number) => void>(() => undefined);

  const performLogout = useCallback(async () => {
    toast.dismiss();
    let purge: PurgeResult | null = null;
    try {
      // Automatic: nobody was asked, so unsent skills evaluations are kept on
      // the device for this examiner rather than deleted (owner decision
      // 2026-11-01).
      purge = await logoutRef.current({ automatic: true });
    } catch {
      // Logout may fail if session already expired
    }
    // Clear session flag and transient storage.
    // Actual auth tokens live in httpOnly cookies (cleared by logout API call above).
    localStorage.removeItem('has_session');
    finishSignOut(navigateRef.current, { reason: 'timeout', purge });
  }, []);

  /** `idleMs`: how much of the idle period has already passed, when it was spent in another tab. */
  const resetTimers = useCallback(
    (idleMs = 0) => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      if (warningRef.current) clearTimeout(warningRef.current);

      // Dismiss any active warning toast
      if (warningShownRef.current) {
        toast.dismiss('idle-warning');
        warningShownRef.current = false;
      }

      const timeoutMs = timeoutMsRef.current;
      const station = atStation();
      const warningSeconds = station ? STATION_WARNING_SECONDS : WARNING_SECONDS;
      const warningMs = Math.max(timeoutMs - warningSeconds * 1000 - idleMs, 0);

      warningRef.current = setTimeout(() => {
        warningShownRef.current = true;
        // Clear cached API data while the user is idle to reduce PII exposure window
        clearCache();
        if (station) {
          const { pathname, search, hash } = window.location;
          // Failing costs the member their place, not their sign-out.
          void saveReturnPoint(`${pathname}${search}${hash}`).catch(() => undefined);
        }
        toast(
          station
            ? 'Still there? Touch the screen to stay signed in. This station signs you out in 30 seconds.'
            : 'Your session will expire in 60 seconds due to inactivity. Move the mouse or press a key to stay logged in.',
          {
            id: 'idle-warning',
            duration: warningSeconds * 1000,
            icon: '\u26A0\uFE0F',
            style: {
              background: 'var(--toast-warning-bg)',
              color: 'var(--toast-warning-text)',
              fontWeight: '500',
            },
          }
        );
      }, warningMs);

      timeoutRef.current = setTimeout(
        () => {
          // Asked once more here: a tab the browser had frozen runs this before
          // it is told what happened in the others.
          const idleElsewhereMs = sinceSharedActivity();
          if (idleElsewhereMs < timeoutMsRef.current) resetTimersRef.current(idleElsewhereMs);
          else void performLogout();
        },
        Math.max(timeoutMs - idleMs, 0)
      );
    },
    [performLogout]
  );

  resetTimersRef.current = resetTimers;

  // The absolute lifetime is enforced by the server whatever the browser does,
  // so the most this can do is give the member time to save their work.
  const applySettings = useCallback((data: SessionSettings) => {
    timeoutMsRef.current =
      (data.session_timeout_minutes ?? DEFAULT_TIMEOUT_MINUTES) * 60 * 1000 - (atStation() ? STATION_HEARTBEAT_MS : 0);
    // The heartbeat re-reads settings every couple of minutes; rescheduling an
    // unchanged warning would dismiss and re-show it each time.
    const endsAtKey = data.session_ends_at ?? null;
    if (capEndsAtRef.current === endsAtKey && capEndsAtRef.current !== undefined) return;
    capEndsAtRef.current = endsAtKey;
    if (capWarningRef.current) clearTimeout(capWarningRef.current);
    toast.dismiss('session-cap-warning');
    if (!data.session_ends_at) return;
    const endsAt = new Date(data.session_ends_at).getTime();
    if (Number.isNaN(endsAt)) return;
    const remaining = endsAt - Date.now();
    if (remaining <= 0) return;
    capWarningRef.current = setTimeout(
      () => {
        const left = Math.max(endsAt - Date.now(), 0);
        toast(
          `Your session reaches its time limit in ${Math.max(Math.ceil(left / 60000), 1)} minutes. Save your work; you will need to sign in again.`,
          {
            id: 'session-cap-warning',
            duration: Math.max(left, 1000),
            icon: '\u26A0\uFE0F',
            style: {
              background: 'var(--toast-warning-bg)',
              color: 'var(--toast-warning-text)',
              fontWeight: '500',
            },
          }
        );
      },
      Math.max(remaining - CAP_WARNING_MS, 0)
    );
  }, []);

  useEffect(() => {
    if (!isAuthenticated) {
      settingsFetchedRef.current = false;
      capEndsAtRef.current = undefined;
      return;
    }

    // Fetch session timeout once per authentication session
    if (!settingsFetchedRef.current) {
      settingsFetchedRef.current = true;
      if (atStation()) timeoutMsRef.current = STATION_DEFAULT_TIMEOUT_MINUTES * 60 * 1000 - STATION_HEARTBEAT_MS;
      void authService
        .getSessionSettings()
        .then((data) => {
          applySettings(data);
          resetTimers(idleBeforeStart());
        })
        .catch(() => {
          // Use default timeout
          resetTimers(idleBeforeStart());
        });
    } else {
      resetTimers();
    }

    // Add activity listeners. Real input also reaches the server, throttled.
    const handler = (event: Event) => {
      if (useAuthStore.getState().unattendedSince !== null) {
        // A page can scroll itself as it opens (a link to one lesson step), so
        // a scroll alone does not show that somebody is there.
        if (event.type === 'scroll') return;
        // Before the heartbeat below, which has to count.
        useAuthStore.setState({ unattendedSince: null });
      }
      resetTimers();
      const now = Date.now();
      if (now - lastSharedRef.current >= SHARE_ACTIVITY_INTERVAL_MS) {
        lastSharedRef.current = now;
        shareActivity(now);
      }
      const interval = atStation() ? STATION_HEARTBEAT_MS : Math.min(HEARTBEAT_INTERVAL_MS, timeoutMsRef.current / 3);
      if (now - lastHeartbeatRef.current < interval) return;
      lastHeartbeatRef.current = now;
      // An ordinary (not background) request, so the server counts it. A 401
      // is handled like any other by the API client; nothing to do here.
      void authService
        .getSessionSettings()
        .then(applySettings)
        .catch(() => undefined);
    };
    const otherTabActive = (event: StorageEvent) => {
      if (event.key === LAST_ACTIVITY_KEY && event.newValue) resetTimers();
    };
    const settingsChanged = () => {
      void authService
        .getSessionSettings()
        .then((data) => {
          applySettings(data);
          resetTimers();
        })
        .catch(() => undefined);
    };
    ACTIVITY_EVENTS.forEach((event) => {
      // Capture: ahead of the control's own handler, whose request has to count.
      // Not for scroll, where it would add every panel that scrolls itself.
      document.addEventListener(event, handler, { passive: true, capture: event !== 'scroll' });
    });
    document.addEventListener(USER_ACTIVITY_EVENT, handler, { passive: true });
    document.addEventListener(SESSION_SETTINGS_CHANGED_EVENT, settingsChanged);
    window.addEventListener('storage', otherTabActive);

    return () => {
      ACTIVITY_EVENTS.forEach((event) => {
        document.removeEventListener(event, handler, { capture: event !== 'scroll' });
      });
      document.removeEventListener(USER_ACTIVITY_EVENT, handler);
      document.removeEventListener(SESSION_SETTINGS_CHANGED_EVENT, settingsChanged);
      window.removeEventListener('storage', otherTabActive);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      if (warningRef.current) clearTimeout(warningRef.current);
      if (capWarningRef.current) clearTimeout(capWarningRef.current);
    };
    // resetTimers, applySettings and performLogout have stable identities (no external deps in useCallback)
  }, [isAuthenticated, resetTimers, applySettings, performLogout]);

  return useCallback(() => timeoutMsRef.current + (atStation() ? STATION_HEARTBEAT_MS : 0), []);
}
