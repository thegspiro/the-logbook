/**
 * Where a station's QR code opens, on the member's phone.
 *
 * Public, because the phone may not be signed in yet: the code lasts a minute,
 * so it is taken for this phone first and the member signs in afterwards.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { CheckCircle2, Loader2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { NoSignalScreen } from '../../../components/NoSignalScreen';
import { useTimezone } from '../../../hooks/useTimezone';
import { useAuthStore } from '../../../stores/authStore';
import { formatTime } from '../../../utils/dateFormatting';
import { getErrorMessage } from '../../../utils/errorHandling';
import { loginPathReturningTo } from '../../../utils/postLoginRedirect';
import { StationApproval } from '../components/StationApproval';
import { StationCodeScanner } from '../components/StationCodeScanner';
import { stationSignInService } from '../services/api';
import type { StationSession } from '../types';

/** The station asks every two seconds whether it may open. */
const SESSION_CHECK_MS = 4_000;
/** How long an approved station has to open, with one more check after it. */
const SESSION_OPENS_WITHIN_MS = 60_000 + SESSION_CHECK_MS;

const EXPIRED = 'That code has expired or was already used. Scan the code on the station again.';

const StationSignInPage: React.FC = () => {
  const tz = useTimezone();
  const { user, isLoading, loadUser, sessionCheckBlocked } = useAuthStore();
  const [checking, setChecking] = useState(true);
  const [stationName, setStationName] = useState<string | null>(null);
  const [openedName, setOpenedName] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessions, setSessions] = useState<StationSession[]>([]);
  const started = useRef(false);
  const userId = user?.id;

  useEffect(() => {
    if (!user && localStorage.getItem('has_session')) void loadUser();
  }, [user, loadUser]);

  const claim = useCallback(async (code: string) => {
    setChecking(true);
    setError(null);
    setOpenedName(null);
    try {
      setStationName((await stationSignInService.claim(code)).station_name);
    } catch (err: unknown) {
      setStationName(null);
      setError(getErrorMessage(err, EXPIRED));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    // The code is spent by the first call, and leaves the address bar so that
    // going back to this page does not try it again.
    const claimFromAddress = (): boolean => {
      const code = window.location.hash.slice(1);
      if (!code) return false;
      window.history.replaceState(window.history.state, '', window.location.pathname);
      void claim(code);
      return true;
    };
    if (!claimFromAddress() && !started.current) {
      void stationSignInService
        .claimed()
        .then(({ station_name }) => setStationName(station_name))
        .catch((err: unknown) => setError(getErrorMessage(err, 'Could not reach The Logbook. Try again.')))
        .finally(() => setChecking(false));
    }
    started.current = true;
    // Scanning the next code with this page still open changes only the part
    // of the address after the #, which does not load the page again.
    window.addEventListener('hashchange', claimFromAddress);
    return () => window.removeEventListener('hashchange', claimFromAddress);
  }, [claim]);

  const loadSessions = useCallback(async () => {
    try {
      setSessions(await stationSignInService.sessions());
    } catch (err: unknown) {
      setError(getErrorMessage(err, 'Could not check where you are signed in.'));
    }
  }, []);

  useEffect(() => {
    if (!userId) return undefined;
    void loadSessions();
    if (!openedName) return undefined;
    // The station collects the sign-in a moment after it is approved here, or
    // later when its own connection dropped. A check that fails is only missed.
    const check = () =>
      void stationSignInService
        .sessions({ background: true })
        .then(setSessions)
        .catch(() => undefined);
    const timer = setInterval(check, SESSION_CHECK_MS);
    const end = setTimeout(() => clearInterval(timer), SESSION_OPENS_WITHIN_MS);
    return () => {
      clearInterval(timer);
      clearTimeout(end);
    };
  }, [userId, openedName, loadSessions]);

  const signOutThere = async (session: StationSession) => {
    try {
      await stationSignInService.endSession(session.id);
      toast.success(`Signed out of ${session.station_name}`);
      setOpenedName(null);
    } catch (err: unknown) {
      toast.error(getErrorMessage(err, 'Could not sign you out there.'));
    }
    await loadSessions();
  };

  const checkingMember = !user && (isLoading || Boolean(localStorage.getItem('has_session')));

  // No answer about who this is: it keeps asking, and this page carries on by
  // itself once it hears, with the station still held.
  if (!user && sessionCheckBlocked) return <NoSignalScreen reason={sessionCheckBlocked} />;

  // Held for this phone for five minutes, which leaves time to sign in.
  if (!checking && stationName && !user && !checkingMember) {
    return <Navigate to={loginPathReturningTo({ pathname: '/station-sign-in' })} replace />;
  }

  return (
    <main
      id="main-content"
      tabIndex={-1}
      data-page-main
      className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 px-4 py-8"
    >
      <h1 className="text-theme-text-primary text-2xl font-bold">Shared stations</h1>
      {checking || checkingMember ? (
        <p role="status" className="text-theme-text-secondary flex items-center gap-2">
          <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
          Checking
        </p>
      ) : (
        <div className="card space-y-4 p-5">
          {openedName ? (
            <div role="status" className="space-y-2">
              <CheckCircle2 className="h-10 w-10 text-green-700 dark:text-green-400" aria-hidden="true" />
              <h2 className="text-theme-text-primary text-xl font-bold break-words">{openedName} is opening</h2>
              <p className="text-theme-text-secondary">
                Press Done on its screen when you finish. You stay signed in on this phone.
              </p>
            </div>
          ) : stationName && user ? (
            <StationApproval
              stationName={stationName}
              onApproved={() => {
                setOpenedName(stationName);
                setStationName(null);
              }}
              onExpired={() => {
                setStationName(null);
                setError(EXPIRED);
              }}
            />
          ) : (
            <p className="text-theme-text-secondary">
              Scan the code on a station&apos;s screen to use it as yourself, without keeping your phone out.
            </p>
          )}
          {error && (
            <p role="alert" className="alert-danger text-theme-alert-danger-text text-sm">
              {error}
            </p>
          )}
          {!stationName && !openedName && <StationCodeScanner onCode={(code) => void claim(code)} />}
        </div>
      )}
      {sessions.length > 0 && (
        <section aria-labelledby="station-sessions" className="card space-y-3 p-5">
          <h2 id="station-sessions" className="text-theme-text-primary text-lg font-bold">
            Where you are signed in
          </h2>
          <ul className="space-y-3">
            {sessions.map((session) => (
              <li key={session.id} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <span className="text-theme-text-primary block font-semibold break-words">
                    {session.station_name}
                  </span>
                  <span className="text-theme-text-secondary block text-sm">since {formatTime(session.since, tz)}</span>
                </span>
                <button
                  type="button"
                  onClick={() => void signOutThere(session)}
                  className="btn-secondary mobile-touch-target shrink-0 text-sm"
                >
                  Sign out there
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {user && (
        <Link
          to="/dashboard"
          className="text-theme-text-secondary mobile-touch-target inline-flex items-center underline"
        >
          Go to your dashboard
        </Link>
      )}
    </main>
  );
};

export default StationSignInPage;
