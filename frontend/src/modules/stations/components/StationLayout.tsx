/**
 * The app as it looks to a member signed in at a shared station.
 *
 * Replaces the normal navigation with a bar naming the station and the member,
 * a way home and a Done button, because the next person at the screen has to
 * see at a glance that somebody is still signed in. No notification bell,
 * search or account menu: each opens something no station may.
 */
import React, { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { Home, LogOut, MonitorX, WifiOff } from 'lucide-react';
import { PageTransition } from '../../../components/ux/PageTransition';
import { useAuthStore } from '../../../stores/authStore';
import { useIsFocusedTask } from '../../../hooks/useFocusedTask';
import { useEnabledModules } from '../../../hooks/useEnabledModules';
import { useIdleTimer } from '../../../hooks/useIdleTimer';
import { useKeyboardInset } from '../../../hooks/useKeyboardInset';
import { useOfflineSyncEngine } from '../../../hooks/useOfflineSyncEngine';
import { useScrollToTopOnNavigate } from '../../../hooks/useScrollToTopOnNavigate';
import { useSessionCheckRetry } from '../../../hooks/useSessionCheckRetry';
import { useSignOutGuard } from '../../../hooks/useSignOutGuard';
import type { CurrentStation } from '../../../types/auth';
import type { PurgeResult } from '../../../utils/purgeLocalMemberData';
import { finishSignOut } from '../../../utils/signedOutReload';
import { checkStationSession } from '../services/api';
import { ConnectToWifiButton } from './ConnectToWifiButton';
import { StationItemScan } from './StationItemScan';
import { STATION_HOME_PATH, isStationPage } from '../stationPages';

/** How long a page can stay up after the member signs out here from their phone. */
const SESSION_CHECK_MS = 5_000;

const NotAtThisStation: React.FC = () => (
  <div className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-16 text-center">
    <MonitorX className="text-theme-text-secondary h-14 w-14" aria-hidden="true" />
    <h1 className="text-theme-text-primary text-2xl font-bold">Not available at this station</h1>
    <p className="text-theme-text-secondary text-lg">
      This station opens only the areas chosen for it. Open this page on your own phone or computer.
    </p>
    <Link to={STATION_HOME_PATH} className="btn-primary inline-flex min-h-14 items-center px-6 text-lg font-semibold">
      Station home
    </Link>
  </div>
);

const NotConnected: React.FC = () => (
  <div className="mx-auto flex max-w-xl flex-col items-center gap-4 px-4 py-16 text-center">
    <WifiOff className="text-theme-text-secondary h-14 w-14" aria-hidden="true" />
    <h1 className="text-theme-text-primary text-2xl font-bold">Not connected</h1>
    <p role="status" className="text-theme-text-secondary text-lg">
      This station lost its connection to The Logbook for too long, so your page is closed. Sign in again when the
      connection returns.
    </p>
    <ConnectToWifiButton />
  </div>
);

export const StationLayout: React.FC<{ station: CurrentStation }> = ({ station }) => {
  useSessionCheckRetry();
  useScrollToTopOnNavigate();
  const idleLimitMs = useIdleTimer();
  useOfflineSyncEngine();
  // Publishes the on-screen keyboard's height for the pages' bottom bars.
  useKeyboardInset();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);
  const mayLogOut = useSignOutGuard();
  // An open knowledge test counts leaving it, and may be submitted for it.
  const focused = useIsFocusedTask();
  const [leaving, setLeaving] = useState(false);
  const [cutOff, setCutOff] = useState(false);
  const { isModuleOn } = useEnabledModules();
  const canScanItems =
    useAuthStore((s) => s.checkPermission)('inventory.view') &&
    station.areas.includes('inventory') &&
    isModuleOn('inventory') &&
    !focused &&
    !cutOff;

  const stationRef = useRef(station);
  useEffect(() => {
    stationRef.current = station;
  }, [station]);

  // The session can be ended from the member's phone or by an IT Manager, and
  // nobody may be at the screen to make the request that would find out.
  useEffect(() => {
    let answeredAt = performance.now();
    // With nothing reaching it for the whole idle limit, the server has ended
    // the session: touching the screen must not keep the page readable. Not
    // sooner, because closing the page loses whatever was being typed.
    const closeIfCutOff = () => setCutOff(performance.now() - answeredAt >= idleLimitMs());
    const check = async () => {
      try {
        const { station: now } = await checkStationSession();
        answeredAt = performance.now();
        // An IT Manager can change its name and areas while it is in use.
        if (now && JSON.stringify(now) !== JSON.stringify(stationRef.current)) {
          useAuthStore.setState((s) => (s.user ? { user: { ...s.user, station: now } } : {}));
        }
      } catch {
        // An ended session has already been signed out by the API client.
      }
      closeIfCutOff();
    };
    const timer = setInterval(() => {
      // Before the check as well as after it: one that hangs never settles.
      closeIfCutOff();
      void check();
    }, SESSION_CHECK_MS);
    return () => clearInterval(timer);
  }, [idleLimitMs]);

  const done = async () => {
    setLeaving(true);
    if (!(await mayLogOut())) {
      setLeaving(false);
      return;
    }
    let purge: PurgeResult | null = null;
    try {
      purge = await logout();
    } finally {
      finishSignOut(navigate, { purge });
    }
  };

  if (pathname === '/dashboard' || pathname === '/') return <Navigate to={STATION_HOME_PATH} replace />;

  return (
    <div className="flex min-h-dvh flex-col bg-linear-to-br from-(--bg-gradient-from) via-(--bg-gradient-via) to-(--bg-gradient-to)">
      <header className="no-print surface-opaque border-theme-surface-border sticky top-0 z-40 border-b">
        <div className="flex items-center gap-3 px-4 py-2">
          {!focused && (
            <Link
              to={STATION_HOME_PATH}
              className="btn-secondary inline-flex min-h-12 shrink-0 items-center gap-2 px-4 font-semibold"
            >
              <Home className="h-5 w-5" aria-hidden="true" />
              Home
            </Link>
          )}
          <div className="min-w-0 flex-1 text-center">
            <p className="text-theme-text-primary truncate text-base font-bold">
              {user?.display_name || user?.username}
            </p>
            <p className="text-theme-text-secondary truncate text-sm">signed in at {station.name}</p>
          </div>
          <button
            type="button"
            onClick={() => void done()}
            disabled={leaving}
            className="btn-primary inline-flex min-h-12 shrink-0 items-center gap-2 px-5 text-lg font-semibold"
          >
            <LogOut className="h-5 w-5" aria-hidden="true" />
            {leaving ? 'Signing out' : 'Done'}
          </button>
        </div>
      </header>
      {canScanItems && <StationItemScan />}
      <main id="main-content" tabIndex={-1} className="flex-1">
        <PageTransition>
          {cutOff ? (
            <NotConnected />
          ) : isStationPage(station.areas, pathname) ? (
            <Suspense fallback={null}>
              <Outlet />
            </Suspense>
          ) : (
            <NotAtThisStation />
          )}
        </PageTransition>
      </main>
    </div>
  );
};
