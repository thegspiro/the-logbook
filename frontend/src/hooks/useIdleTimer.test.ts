import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const mockLogout = vi.fn();
const mockNavigate = vi.fn();
const mockGetSessionSettings = vi.fn();
const mockLoadPage = vi.fn();
let mockUnattendedSince: number | null = null;
let mockUser: unknown = null;
const mockSaveReturnPoint = vi.fn();

vi.mock('react-router', () => ({ useNavigate: () => mockNavigate }));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { dismiss: vi.fn() }),
}));
vi.mock('../utils/apiCache', () => ({ clearCache: vi.fn() }));
vi.mock('../services/api', () => ({
  authService: { getSessionSettings: () => mockGetSessionSettings() as unknown },
}));
vi.mock('../stores/authStore', () => ({
  useAuthStore: Object.assign(
    (selector: (s: unknown) => unknown) => selector({ logout: mockLogout, isAuthenticated: true }),
    {
      getState: () => ({ signOutUnconfirmed: false, unattendedSince: mockUnattendedSince, user: mockUser }),
      setState: (s: { unattendedSince: null }) => {
        mockUnattendedSince = s.unattendedSince;
      },
    }
  ),
}));
vi.mock('../modules/stations/services/stationScreenApi', () => ({
  saveReturnPoint: (path: string) => mockSaveReturnPoint(path) as unknown,
}));
vi.mock('../utils/browserNavigation', () => ({ loadPage: (path: string) => mockLoadPage(path) as unknown }));

import toast from 'react-hot-toast';
import { readSignedOutNotice } from '../utils/signedOutNotice';
import {
  LAST_ACTIVITY_KEY,
  useIdleTimer,
  signalUserActivity,
  signalSessionSettingsChanged,
  USER_ACTIVITY_EVENT,
} from './useIdleTimer';

const TIMEOUT_MINUTES = 15;
const TIMEOUT_MS = TIMEOUT_MINUTES * 60 * 1000;

beforeEach(() => {
  vi.clearAllMocks();
  mockLogout.mockReset();
  mockLogout.mockResolvedValue(null);
  sessionStorage.clear();
  localStorage.clear();
  mockUnattendedSince = null;
  mockUser = null;
  mockSaveReturnPoint.mockReset();
  mockSaveReturnPoint.mockResolvedValue(undefined);
  mockGetSessionSettings.mockResolvedValue({ session_timeout_minutes: TIMEOUT_MINUTES });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Let the session-settings promise resolve so the timers are armed. */
async function armTimers() {
  await vi.advanceTimersByTimeAsync(0);
}

describe('useIdleTimer', () => {
  describe('an app that opened by itself when the signal came back', () => {
    it('signs out on the deadline set when somebody last touched it', async () => {
      mockUnattendedSince = Date.now() - 10 * 60 * 1000;
      renderHook(() => useIdleTimer());
      await armTimers();

      await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 1_000);
      expect(mockLogout).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(mockLogout).toHaveBeenCalledTimes(1);
    });

    it('is attended again before the first input is reported to the server', async () => {
      mockUnattendedSince = Date.now();
      renderHook(() => useIdleTimer());
      await armTimers();
      let whenReported: number | null | undefined;
      mockGetSessionSettings.mockImplementation(() => {
        whenReported = mockUnattendedSince;
        return Promise.resolve({ session_timeout_minutes: TIMEOUT_MINUTES });
      });
      document.dispatchEvent(new Event('keydown'));
      expect(whenReported).toBeNull();
    });

    it('is attended again before a button pressed by a click alone does anything', async () => {
      mockUnattendedSince = Date.now();
      renderHook(() => useIdleTimer());
      await armTimers();
      const button = document.body.appendChild(document.createElement('button'));
      let whenPressed: number | null | undefined;
      button.addEventListener('click', () => {
        whenPressed = mockUnattendedSince;
      });
      button.click();
      button.remove();
      expect(whenPressed).toBeNull();
    });

    it('stays unattended when the page scrolls itself, but not when a wheel is turned', async () => {
      const openedAt = Date.now();
      mockUnattendedSince = openedAt;
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockClear();

      document.dispatchEvent(new Event('scroll'));
      expect(mockUnattendedSince).toBe(openedAt);
      expect(mockGetSessionSettings).not.toHaveBeenCalled();

      document.dispatchEvent(new Event('wheel'));
      expect(mockUnattendedSince).toBeNull();
    });

    it('does not count a panel inside the page scrolling itself', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockClear();
      const panel = document.body.appendChild(document.createElement('div'));
      panel.dispatchEvent(new Event('scroll'));
      panel.remove();
      expect(mockGetSessionSettings).not.toHaveBeenCalled();
    });

    it('gives the full time again once somebody uses it', async () => {
      mockUnattendedSince = Date.now() - 10 * 60 * 1000;
      renderHook(() => useIdleTimer());
      await armTimers();
      document.dispatchEvent(new Event('keydown'));

      await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 1_000);
      expect(mockLogout).not.toHaveBeenCalled();
    });
  });

  describe('reporting real input to the server', () => {
    // The server counts only requests a person caused, and a person typing a
    // long report makes none. Without a heartbeat the server would end that
    // session while the browser's own timer still called it active.
    const HEARTBEAT_MS = 2 * 60 * 1000;

    it('sends a request on real input', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockClear();

      document.dispatchEvent(new Event('keydown'));

      expect(mockGetSessionSettings).toHaveBeenCalledTimes(1);
    });

    it('does not send one per keystroke', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockClear();

      document.dispatchEvent(new Event('keydown'));
      document.dispatchEvent(new Event('keydown'));
      document.dispatchEvent(new Event('mousedown'));

      expect(mockGetSessionSettings).toHaveBeenCalledTimes(1);
    });

    it('sends another once the interval has passed', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockClear();

      document.dispatchEvent(new Event('keydown'));
      await vi.advanceTimersByTimeAsync(HEARTBEAT_MS + 1000);
      document.dispatchEvent(new Event('keydown'));

      expect(mockGetSessionSettings).toHaveBeenCalledTimes(2);
    });

    it('also reports input the DOM does not see, such as an NFC tap', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockClear();

      signalUserActivity();

      expect(mockGetSessionSettings).toHaveBeenCalledTimes(1);
    });

    it('sends nothing while nobody is there', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockClear();

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);

      expect(mockGetSessionSettings).not.toHaveBeenCalled();
    });

    it('does not sign the member out when the heartbeat fails', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      mockGetSessionSettings.mockRejectedValue(new Error('offline'));

      document.dispatchEvent(new Event('keydown'));
      await vi.advanceTimersByTimeAsync(0);

      expect(mockLogout).not.toHaveBeenCalled();
    });
  });

  it('logs out after the configured idle period', async () => {
    renderHook(() => useIdleTimer());
    await armTimers();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1000);

    expect(mockLogout).toHaveBeenCalled();
  });

  it('signs out as an automatic sign-out, which keeps unsent skills evaluations', async () => {
    renderHook(() => useIdleTimer());
    await armTimers();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1000);

    expect(mockLogout).toHaveBeenCalledWith({ automatic: true });
  });

  it('loads the sign-in page afresh and leaves it the reason', async () => {
    mockLogout.mockResolvedValue({ unsyncedDiscarded: 2 });
    renderHook(() => useIdleTimer());
    await armTimers();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1000);

    // A page load, not an in-app move: the module stores still hold what this
    // member opened.
    expect(mockLoadPage).toHaveBeenCalledWith('/login');
    expect(mockNavigate).not.toHaveBeenCalled();
    expect(readSignedOutNotice()).toEqual({ reason: 'timeout', unsyncedDiscarded: 2 });
  });

  it('keeps the session alive when a surface signals activity', async () => {
    // An NFC tap fires no mouse, key, scroll or touch event, so a check-in
    // station in constant use looked idle and logged itself out mid-drill.
    renderHook(() => useIdleTimer());
    await armTimers();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 60_000);
    signalUserActivity();
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 60_000);

    expect(mockLogout).not.toHaveBeenCalled();
  });

  it('still times out a station nobody is tapping', async () => {
    // A reset, not an exemption: the control exists for exactly this state —
    // an authenticated session left unattended in a bay, showing the names of
    // everyone who has checked in.
    renderHook(() => useIdleTimer());
    await armTimers();

    signalUserActivity();
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1000);

    expect(mockLogout).toHaveBeenCalled();
  });

  it('is reset by ordinary DOM input too', async () => {
    renderHook(() => useIdleTimer());
    await armTimers();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 60_000);
    document.dispatchEvent(new Event('mousedown'));
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 60_000);

    expect(mockLogout).not.toHaveBeenCalled();
  });

  describe('with the app open in two tabs', () => {
    // Signing out ends the session both tabs share, so a tab left behind must
    // not do it while the member is working in the other one.
    const workInTheOtherTab = () => {
      const at = String(Date.now());
      localStorage.setItem(LAST_ACTIVITY_KEY, at);
      window.dispatchEvent(new StorageEvent('storage', { key: LAST_ACTIVITY_KEY, newValue: at }));
    };

    it('stays signed in while the other tab is in use', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();

      await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 60_000);
      workInTheOtherTab();
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 60_000);

      expect(mockLogout).not.toHaveBeenCalled();
    });

    it('takes the warning down once the other tab is used', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 30_000);
      vi.mocked(toast.dismiss).mockClear();

      workInTheOtherTab();

      expect(toast.dismiss).toHaveBeenCalledWith('idle-warning');
    });

    it('checks for work it was not told about before signing out', async () => {
      // A frozen background tab runs its overdue timer before it hears of
      // anything that happened while it slept.
      renderHook(() => useIdleTimer());
      await armTimers();

      await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 120_000);
      localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now()));
      await vi.advanceTimersByTimeAsync(TIMEOUT_MS - 60_000);
      expect(mockLogout).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(120_000);
      expect(mockLogout).toHaveBeenCalled();
    });

    it('tells the other tabs about input here', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      await vi.advanceTimersByTimeAsync(60_000);

      document.dispatchEvent(new Event('mousedown'));

      expect(localStorage.getItem(LAST_ACTIVITY_KEY)).toBe(String(Date.now()));
    });

    it('still signs out when nobody uses either tab', async () => {
      renderHook(() => useIdleTimer());
      await armTimers();
      workInTheOtherTab();

      await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1000);

      expect(mockLogout).toHaveBeenCalled();
    });
  });

  it('signals through a custom event, never a synthetic keystroke', () => {
    // A fake `keydown` would also reach every other keyboard listener on the
    // page — including the station's USB-reader capture, which would read it
    // as part of a card serial.
    const onKeyDown = vi.fn();
    const onCustom = vi.fn();
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener(USER_ACTIVITY_EVENT, onCustom);

    signalUserActivity();

    expect(onCustom).toHaveBeenCalled();
    expect(onKeyDown).not.toHaveBeenCalled();

    document.removeEventListener('keydown', onKeyDown);
    document.removeEventListener(USER_ACTIVITY_EVENT, onCustom);
  });

  it('stops listening once unmounted', async () => {
    const { unmount } = renderHook(() => useIdleTimer());
    await armTimers();
    unmount();

    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1000);

    expect(mockLogout).not.toHaveBeenCalled();
  });

  describe('the session lifetime warning', () => {
    const FIVE_MINUTES_MS = 5 * 60 * 1000;

    function warnings() {
      return vi
        .mocked(toast)
        .mock.calls.filter(([, opts]) => (opts as { id?: string } | undefined)?.id === 'session-cap-warning');
    }

    it('warns five minutes before the lifetime ends, and not before', async () => {
      const endsAt = new Date(Date.now() + 60 * 60 * 1000).toISOString();
      mockGetSessionSettings.mockResolvedValue({
        session_timeout_minutes: 24 * 60,
        session_ends_at: endsAt,
      });
      renderHook(() => useIdleTimer());
      await armTimers();

      await vi.advanceTimersByTimeAsync(60 * 60 * 1000 - FIVE_MINUTES_MS - 1000);
      expect(warnings()).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(2000);
      expect(warnings()).toHaveLength(1);
    });

    it('does not warn when the lifetime cap is off', async () => {
      mockGetSessionSettings.mockResolvedValue({
        session_timeout_minutes: 24 * 60,
        session_ends_at: null,
      });
      renderHook(() => useIdleTimer());
      await armTimers();

      await vi.advanceTimersByTimeAsync(10 * 60 * 60 * 1000);
      expect(warnings()).toHaveLength(0);
    });
  });

  it('re-reads the limits when told the session type changed', async () => {
    renderHook(() => useIdleTimer());
    await armTimers();
    mockGetSessionSettings.mockClear();
    mockGetSessionSettings.mockResolvedValue({ session_timeout_minutes: 720 });

    signalSessionSettingsChanged();
    await armTimers();

    expect(mockGetSessionSettings).toHaveBeenCalledTimes(1);
    // The old 15-minute timer must not sign the kiosk out.
    await vi.advanceTimersByTimeAsync(TIMEOUT_MS + 1000);
    expect(mockLogout).not.toHaveBeenCalled();
  });
});

describe('at a shared station', () => {
  // Ten seconds inside the server's five minutes; see STATION_HEARTBEAT_MS.
  const SIGNS_OUT_MS = 5 * 60 * 1000 - 10_000;

  beforeEach(() => {
    mockUser = { station: { id: 's', name: 'Bay desk', areas: ['inventory'] } };
    mockGetSessionSettings.mockResolvedValue({ session_timeout_minutes: 5 });
    window.history.replaceState(null, '', '/inventory/items?search=boots');
  });

  it('warns 30 seconds ahead and keeps the page, then signs out as automatic', async () => {
    renderHook(() => useIdleTimer());
    await armTimers();
    await vi.advanceTimersByTimeAsync(SIGNS_OUT_MS - 31_000);
    expect(toast).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(toast).toHaveBeenCalledWith(expect.stringContaining('signs you out in 30 seconds'), expect.anything());
    expect(mockSaveReturnPoint).toHaveBeenCalledWith('/inventory/items?search=boots');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mockLogout).toHaveBeenCalledWith({ automatic: true });
  });

  it('signs out even when the page could not be kept', async () => {
    mockSaveReturnPoint.mockRejectedValue(new Error('Network Error'));
    renderHook(() => useIdleTimer());
    await armTimers();
    await vi.advanceTimersByTimeAsync(SIGNS_OUT_MS + 1_000);
    expect(mockLogout).toHaveBeenCalledTimes(1);
  });

  it('gives the page the idle limit the server applies', async () => {
    mockGetSessionSettings.mockResolvedValue({ session_timeout_minutes: 12 });
    const { result } = renderHook(() => useIdleTimer());
    expect(result.current()).toBe(5 * 60_000);
    await armTimers();
    expect(result.current()).toBe(12 * 60_000);
  });

  it('never keeps a page on somebody’s own device', async () => {
    mockUser = {};
    renderHook(() => useIdleTimer());
    await armTimers();
    await vi.advanceTimersByTimeAsync(SIGNS_OUT_MS);
    expect(mockSaveReturnPoint).not.toHaveBeenCalled();
  });
});
