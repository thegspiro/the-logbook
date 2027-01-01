/**
 * What a shared station shows while nobody is signed in at it.
 *
 * The server says what that is, every two seconds: a code for setting the
 * screen up, the QR code to sign in with, or "finish on your phone". Nothing
 * here works without a connection, so losing it replaces the code at once
 * rather than leaving one on screen that cannot open anything.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Loader2, MonitorOff, Smartphone, WifiOff } from 'lucide-react';
import { useAuthStore } from '../../../stores/authStore';
import { useSessionCheckRetry } from '../../../hooks/useSessionCheckRetry';
import { clearSignedOutNotice, readSignedOutNotice, unsyncedDiscardedMessage } from '../../../utils/signedOutNotice';
import { CardSignIn } from '../components/CardSignIn';
import { ConnectToWifiButton } from '../components/ConnectToWifiButton';
import { RoomCheckInPanel } from '../components/RoomCheckInPanel';
import { StationCode } from '../components/StationCode';
import { isPlausibleCardSerial } from '../../membership/constants/idCards';
import { useCodeReader } from '../hooks/useCodeReader';
import { useRoomCheckIn } from '../hooks/useRoomCheckIn';
import { stationDeviceService } from '../services/api';
import { setStationDevice } from '../setStationDevice';
import { STATION_HOME_PATH, isStationPage } from '../stationPages';
import type { DeviceStatus, OpenedStation } from '../types';

const POLL_MS = 2_000;
/** Failed checks in a row before the screen says it is offline. */
const OFFLINE_AFTER = 2;

type Screen = DeviceStatus['state'] | 'starting' | 'offline';

interface FrameProps {
  children: React.ReactNode;
  name?: string | null | undefined;
  /** Closer together, so two codes and their buttons fit a 7-inch screen. */
  tight?: boolean;
}

const Frame: React.FC<FrameProps> = ({ children, name, tight }) => (
  <main
    id="main-content"
    tabIndex={-1}
    className={`flex min-h-dvh flex-col items-center justify-center text-center ${tight ? 'gap-3 p-3' : 'gap-6 p-6'}`}
  >
    {name && <p className="text-theme-text-primary text-2xl font-bold break-words sm:text-3xl">{name}</p>}
    {children}
  </main>
);

const StationScreenPage: React.FC = () => {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const loadUser = useAuthStore((s) => s.loadUser);
  const openStation = useAuthStore((s) => s.openStation);
  const endSessionLocally = useAuthStore((s) => s.endSessionLocally);
  // Stays up until the next sign-in: the member may have walked off when the
  // station signed them out for being idle.
  const [signedOutNotice] = useState(readSignedOutNotice);
  const discarded = useAuthStore((s) => s.lastLogoutPurge)?.unsyncedDiscarded ?? signedOutNotice.unsyncedDiscarded ?? 0;
  useEffect(clearSignedOutNotice, []);
  const [screen, setScreen] = useState<Screen>('starting');
  const [name, setName] = useState<string | null>(null);
  const [setupCode, setSetupCode] = useState<string | null>(null);
  const [signInCode, setSignInCode] = useState<string | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [takesCards, setTakesCards] = useState(false);
  const [showsCheckIn, setShowsCheckIn] = useState(false);
  const room = useRoomCheckIn(screen === 'waiting' && showsCheckIn);
  // Non-null while a member is using a card; `read` counts the cards shown.
  const [cardEntry, setCardEntry] = useState<{ card: string | null; read: number } | null>(null);
  const failures = useRef(0);
  // State as well as a ref: the member is signed in a moment before this page
  // knows where to take them, and must not be sent home in between.
  const openingRef = useRef(false);
  const [opening, setOpening] = useState(false);
  // When the screen should ask for its next sign-in code (performance.now ms;
  // a Pi's clock can jump by years when it first reaches the network).
  const nextCodeAt = useRef(0);
  const holdsSetupCode = useRef(false);
  const lookedForSetup = useRef(false);
  // Setup signs out whoever is using this browser and clears their unfinished
  // work, so they agree to that before there is a code to accept.
  const [askFirst, setAskFirst] = useState(false);
  const agreed = useRef(false);

  // A restart mid-visit: the member's session outlived the browser. While
  // whether it did cannot be told, nobody is asked to sign in again.
  const visitUnknown = useAuthStore((s) => s.sessionCheckBlocked !== null);
  useSessionCheckRetry();
  useEffect(() => {
    if (!user && localStorage.getItem('has_session')) void loadUser();
  }, [user, loadUser]);

  const setUp = useCallback(async () => {
    // Asked once with no code on screen too: a code accepted just before a
    // reload is still this browser's to collect, and a new one would replace it.
    if (holdsSetupCode.current || !lookedForSetup.current) {
      const { state } = await stationDeviceService.checkSetup();
      lookedForSetup.current = true;
      // Ready: this answer carried the device cookie, so the next status check
      // finds a station.
      if (state === 'waiting' && holdsSetupCode.current) return;
      holdsSetupCode.current = false;
      setSetupCode(null);
      if (state === 'ready') {
        // The server signed out whoever was using this browser; clear what
        // they left on it.
        if (localStorage.getItem('has_session')) await endSessionLocally();
        return;
      }
    }
    if (!agreed.current && localStorage.getItem('has_session')) {
      setAskFirst(true);
      return;
    }
    const { code } = await stationDeviceService.startSetup();
    holdsSetupCode.current = true;
    setSetupCode(code);
  }, [endSessionLocally]);

  const open = useCallback(
    async (call: () => Promise<OpenedStation>) => {
      openingRef.current = true;
      setOpening(true);
      try {
        const returnPath = await openStation(call);
        const areas = useAuthStore.getState().user?.station?.areas ?? [];
        const pathname = returnPath?.split(/[?#]/)[0] ?? '';
        void navigate(returnPath && isStationPage(areas, pathname) ? returnPath : STATION_HOME_PATH, { replace: true });
      } catch (err: unknown) {
        openingRef.current = false;
        setOpening(false);
        throw err;
      }
    },
    [navigate, openStation]
  );

  const check = useCallback(async () => {
    const status = await stationDeviceService.status();
    setStationDevice(status.state !== 'unregistered');
    setName(status.station_name);
    setTakesCards(status.card_sign_in);
    setShowsCheckIn(status.show_check_in);
    if (status.state === 'unregistered') {
      await setUp();
    } else if (status.state === 'waiting') {
      if (performance.now() >= nextCodeAt.current) {
        const { code, refresh_in } = await stationDeviceService.newSignInCode();
        setSignInCode(code);
        nextCodeAt.current = performance.now() + refresh_in * 1000;
      }
    } else {
      // The code that was on screen is spent.
      setSignInCode(null);
      nextCodeAt.current = 0;
    }
    if (status.state === 'approved' && !openingRef.current) {
      await open(() => stationDeviceService.open());
      return;
    }
    setScreen(status.state);
  }, [open, setUp]);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        await check();
        failures.current = 0;
      } catch {
        failures.current += 1;
        if (!stopped && failures.current >= OFFLINE_AFTER) {
          setScreen('offline');
          setSignInCode(null);
          nextCodeAt.current = 0;
        }
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [check]);

  const cancel = async () => {
    setCancelling(true);
    try {
      await stationDeviceService.cancel();
      await check();
    } catch {
      // The next check says what is true.
    } finally {
      setCancelling(false);
    }
  };

  // Only while the sign-in code is up: disconnected, switched off or busy with
  // somebody's phone, a card would open nothing.
  const cardsWork = screen === 'waiting' && takesCards && signInCode !== null && !visitUnknown;
  if (cardEntry && !cardsWork && !opening) setCardEntry(null);
  useCodeReader(cardsWork, (card) => {
    if (!isPlausibleCardSerial(card)) return false;
    // A second card shown while the first is being checked is ignored.
    if (!openingRef.current) setCardEntry((entry) => ({ card, read: (entry?.read ?? 0) + 1 }));
    return true;
  });
  const closeCard = useCallback(() => setCardEntry(null), []);

  if (user?.station && !opening) return <Navigate to={STATION_HOME_PATH} replace />;

  const origin = window.location.origin;

  if (screen === 'offline') {
    return (
      <Frame name={name}>
        <WifiOff className="text-theme-text-secondary h-16 w-16" aria-hidden="true" />
        <h1 className="text-theme-text-primary text-3xl font-bold">Not connected</h1>
        <p role="status" className="text-theme-text-secondary max-w-xl text-lg">
          This station cannot reach The Logbook. It will open by itself when the connection returns. If this Wi-Fi asks
          for a sign-in or a button press, do that first.
        </p>
        <ConnectToWifiButton />
      </Frame>
    );
  }

  if (screen === 'off') {
    return (
      <Frame name={name}>
        <MonitorOff className="text-theme-text-secondary h-16 w-16" aria-hidden="true" />
        <h1 className="text-theme-text-primary text-3xl font-bold">This station is switched off</h1>
        <p className="text-theme-text-secondary max-w-xl text-lg">Your IT Manager can switch it back on.</p>
      </Frame>
    );
  }

  if (screen === 'claimed' || screen === 'approved') {
    return (
      <Frame name={name}>
        <Smartphone className="text-theme-text-secondary h-16 w-16" aria-hidden="true" />
        <div role="status">
          <h1 className="text-theme-text-primary text-3xl font-bold">Finish on your phone</h1>
        </div>
        <p className="text-theme-text-secondary max-w-xl text-lg">
          This screen opens as soon as you confirm it is you there.
        </p>
        <button
          type="button"
          onClick={() => void cancel()}
          disabled={cancelling}
          className="btn-secondary min-h-14 px-8 text-lg font-semibold"
        >
          Cancel
        </button>
      </Frame>
    );
  }

  if (screen === 'unregistered' && askFirst) {
    return (
      <Frame>
        <h1 className="text-theme-text-primary text-3xl font-bold">Somebody is signed in here</h1>
        <p className="text-theme-text-secondary max-w-xl text-lg">
          Setting this screen up as a station signs them out and clears any work they have not sent, such as a half-done
          equipment check. Finish or send it first.
        </p>
        <button
          type="button"
          onClick={() => {
            agreed.current = true;
            setAskFirst(false);
          }}
          className="btn-primary min-h-14 px-8 text-lg font-semibold"
        >
          Sign out and set up
        </button>
        <Link to="/" className="text-theme-text-secondary mobile-touch-target inline-flex items-center underline">
          Back to The Logbook
        </Link>
      </Frame>
    );
  }

  if (screen === 'unregistered' && setupCode) {
    return (
      <Frame>
        <h1 className="text-theme-text-primary text-3xl font-bold">Set up this station</h1>
        <StationCode value={`${origin}/admin/stations#setup=${setupCode}`} label="Station setup code" />
        <p className="text-theme-text-secondary max-w-xl text-lg">
          Have your IT Manager scan this code, or enter it under Administration, Shared Stations.
        </p>
        <p className="text-theme-text-primary font-mono text-4xl font-bold tracking-widest">{setupCode}</p>
        <Link to="/login" className="text-theme-text-secondary mobile-touch-target inline-flex items-center underline">
          Not setting up a station? Sign in here instead
        </Link>
      </Frame>
    );
  }

  if (cardsWork && cardEntry) {
    return (
      <Frame name={name}>
        <CardSignIn
          key={cardEntry.read}
          card={cardEntry.card}
          onSubmit={(card, pin) => open(() => stationDeviceService.openWithCard(card, pin))}
          onClose={closeCard}
        />
      </Frame>
    );
  }

  if (screen === 'waiting' && signInCode && !visitUnknown) {
    const signInUrl = `${origin}/station-sign-in#${signInCode}`;
    const useCard = takesCards && (
      <button
        type="button"
        onClick={() => setCardEntry({ card: null, read: 0 })}
        className={`btn-secondary font-semibold ${room?.events.length ? 'min-h-12 px-6 text-base' : 'min-h-14 px-8 text-lg'}`}
      >
        Use my card instead
      </button>
    );
    const discardedNotice = discarded > 0 && (
      <p role="status" className="alert-warning text-theme-alert-warning-text max-w-xl text-base">
        {unsyncedDiscardedMessage(discarded)}
      </p>
    );
    if (room?.events.length) {
      return (
        <Frame name={name} tight>
          <h1 className="sr-only">Sign in at this station, or check in to the event</h1>
          <div className="flex w-full max-w-5xl flex-col items-center gap-10 sm:flex-row sm:items-start sm:gap-6">
            <RoomCheckInPanel room={room} />
            <section
              aria-labelledby="station-sign-in"
              className="border-theme-surface-border flex min-w-0 flex-1 flex-col items-center gap-3 max-sm:border-t max-sm:pt-8 sm:border-l sm:pl-6"
            >
              <h2 id="station-sign-in" className="text-theme-text-primary text-2xl font-bold">
                Use this station
              </h2>
              <StationCode half value={signInUrl} label="Sign-in code" />
              <p className="text-theme-text-secondary text-base">Scan with your phone to sign in on this screen.</p>
              {useCard}
            </section>
          </div>
          {discardedNotice}
        </Frame>
      );
    }
    return (
      <Frame name={name}>
        <h1 className="text-theme-text-primary text-3xl font-bold">Scan with your phone to sign in</h1>
        <StationCode value={signInUrl} label="Sign-in code" />
        {useCard}
        <p className="text-theme-text-secondary max-w-xl text-lg">
          Use your phone&apos;s camera. If this station signed you out for being idle, signing in within 30 minutes
          takes you back to the same page.
        </p>
        {discardedNotice}
      </Frame>
    );
  }

  return (
    <Frame name={name}>
      <Loader2 className="text-theme-text-muted h-12 w-12 animate-spin" aria-hidden="true" />
      <p role="status" className="text-theme-text-secondary text-lg">
        Starting this station
      </p>
    </Frame>
  );
};

export default StationScreenPage;
