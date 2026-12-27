/**
 * App Update Detection Hook
 *
 * Proactively checks for new frontend deployments by polling a
 * `/version.json` file whose `buildId` is stamped at build time.
 *
 * Checks are triggered by:
 *  - Route navigation (React Router location changes)
 *  - Tab/window gaining focus (visibilitychange)
 *  - A periodic fallback interval (every 5 minutes)
 *
 * All triggers are rate-limited so the server sees at most one
 * request per `MIN_CHECK_INTERVAL_MS` window.
 *
 * Each allowed check also nudges the service worker registration, so an
 * installed PWA picks up a new deployment without waiting for the browser's
 * own ~24h service worker update cadence. This hook (via UpdateNotification,
 * mounted above the router) is the single owner of update detection.
 *
 * A detected update is applied two ways: immediately when the user taps
 * "Reload now" on the banner, or automatically on the next route change —
 * a natural boundary where page state is discarded anyway. Dismissing the
 * banner suppresses both until the next deployment.
 *
 * Applying goes through `applyAppUpdate`, which escalates when a reload does
 * not actually land on the new build. Some devices cannot be fixed by a
 * reload at all — a service worker still serving an old precached shell will
 * serve it again on the next load — and this hook used to retry that reload
 * forever. Once the ladder is out of remedies `updateBlocked` goes true and
 * the automatic retries stop, so the banner can ask for Force refresh instead
 * of reloading the member's page on every navigation to no effect.
 */

import { useEffect, useRef, useCallback, useState } from 'react';
import { useLocation } from 'react-router';
import { nudgeServiceWorkerUpdate } from '../utils/serviceWorkerUpdate';
import { fetchServerBuildId, getCurrentBuildId } from '../utils/appVersion';
import { applyAppUpdate, clearUpdateAttempts, nextRemedy } from '../utils/updateRecovery';

/** Minimum time between two consecutive version checks (60 seconds). */
const MIN_CHECK_INTERVAL_MS = 60_000;

/** Fallback polling interval when no navigation or focus events fire. */
const POLL_INTERVAL_MS = 5 * 60_000; // 5 minutes

/** Re-prompt after a deferral so a security update is not ignored forever. */
const UPDATE_REMINDER_MS = 60 * 60_000; // 1 hour

export interface AppUpdateState {
  /** True once a newer build has been detected on the server. */
  updateAvailable: boolean;
  /**
   * True when automatic recovery has been exhausted: this device has already
   * failed to apply the detected build more than once, so reloading again
   * would not help. The member needs Force refresh.
   */
  updateBlocked: boolean;
  /** Reload the page to apply the new version. */
  applyUpdate: () => void;
  /** Defer the notification for one hour. */
  dismiss: () => void;
}

export function useAppUpdate(): AppUpdateState {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [updateBlocked, setUpdateBlocked] = useState(false);
  const lastCheckRef = useRef(0);
  const deferredBuildRef = useRef<{ buildId: string; until: number } | null>(null);
  const detectedBuildRef = useRef<string | null>(null);
  const location = useLocation();

  const checkForUpdate = useCallback(async () => {
    // Skip in dev or when offline
    if (!getCurrentBuildId() || !navigator.onLine) return;

    // Rate-limit
    const now = Date.now();
    if (now - lastCheckRef.current < MIN_CHECK_INTERVAL_MS) return;
    lastCheckRef.current = now;

    // Piggyback a service worker update check on the same cadence. Keeping
    // the worker fresh here — rather than waiting for the browser's own ~24h
    // check — is what lets an installed PWA apply a deployment in one reload.
    nudgeServiceWorkerUpdate();

    const serverBuildId = await fetchServerBuildId();
    if (serverBuildId === null) return; // offline, or the check itself failed

    if (serverBuildId === getCurrentBuildId()) {
      // The running build matches what is deployed, which is the only proof an
      // update actually took. Anything the escalation ladder was tracking is
      // resolved, so the next deployment starts from a plain reload again.
      clearUpdateAttempts();
      setUpdateBlocked(false);
      return;
    }

    const deferred = deferredBuildRef.current;
    const isStillDeferred = deferred?.buildId === serverBuildId && Date.now() < deferred.until;
    if (!isStillDeferred) {
      detectedBuildRef.current = serverBuildId;
      setUpdateAvailable(true);
      setUpdateBlocked(nextRemedy(serverBuildId) === 'exhausted');
    }
  }, []);

  const applyUpdate = useCallback(async (): Promise<void> => {
    // Not a bare reload: on an installed PWA the old service worker would
    // serve its old precached index.html, making the reload a visible no-op.
    // applyAppUpdate escalates past that when a previous attempt at this same
    // build already came back on the old one.
    const remedy = await applyAppUpdate(detectedBuildRef.current ?? undefined);
    if (remedy === 'exhausted') setUpdateBlocked(true);
  }, []);

  /** Fire-and-forget form for the banner's onClick. */
  const applyUpdateNow = useCallback((): void => {
    void applyUpdate();
  }, [applyUpdate]);

  // Check on route change
  useEffect(() => {
    void checkForUpdate();
  }, [location.pathname, checkForUpdate]);

  // Apply a pending update automatically on the NEXT route change after
  // detection. A navigation discards page state anyway, so reloading there is
  // invisible except for the refresh itself — members who never tap the
  // banner still get the new build. Deliberately not the same navigation that
  // detected the update (detection is async, and reloading a page someone is
  // already reading is the interruption this avoids), and dismissing the
  // banner also opts out of this until the next deployment.
  const prevPathRef = useRef(location.pathname);
  useEffect(() => {
    if (location.pathname === prevPathRef.current) return;
    prevPathRef.current = location.pathname;
    // Not on the way into a knowledge test: the reload would count as the
    // member leaving it. The navigation out of the test applies the update.
    const intoTest = location.pathname.startsWith('/training/knowledge-tests/attempts/');
    if (updateAvailable && !updateBlocked && !intoTest) {
      void applyUpdate();
    }
  }, [location.pathname, updateAvailable, updateBlocked, applyUpdate]);

  // Check on tab focus
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdate();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [checkForUpdate]);

  // Check immediately when a device regains connectivity instead of waiting
  // for the next five-minute poll.
  useEffect(() => {
    const handleOnline = () => {
      lastCheckRef.current = 0;
      void checkForUpdate();
    };
    window.addEventListener('online', handleOnline);
    return () => window.removeEventListener('online', handleOnline);
  }, [checkForUpdate]);

  // Periodic fallback
  useEffect(() => {
    const id = setInterval(() => {
      void checkForUpdate();
    }, POLL_INTERVAL_MS);
    return () => clearInterval(id);
  }, [checkForUpdate]);

  const dismiss = useCallback(() => {
    setUpdateAvailable(false);
    const buildId = detectedBuildRef.current;
    if (buildId) {
      deferredBuildRef.current = { buildId, until: Date.now() + UPDATE_REMINDER_MS };
    }
  }, []);

  return { updateAvailable, updateBlocked, applyUpdate: applyUpdateNow, dismiss };
}
