import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const mockLogout = vi.fn();
const mockNavigate = vi.fn();
const mockGetSessionSettings = vi.fn();

vi.mock('react-router', () => ({ useNavigate: () => mockNavigate }));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { dismiss: vi.fn() }),
}));
vi.mock('../utils/apiCache', () => ({ clearCache: vi.fn() }));
vi.mock('../services/api', () => ({
  authService: { getSessionSettings: () => mockGetSessionSettings() as unknown },
}));
vi.mock('../stores/authStore', () => ({
  useAuthStore: (selector: (s: unknown) => unknown) => selector({ logout: mockLogout, isAuthenticated: true }),
}));

import toast from 'react-hot-toast';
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
  localStorage.clear();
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
