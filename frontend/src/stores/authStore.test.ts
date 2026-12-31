import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from '@testing-library/react';

// ---- Mocks (must be declared before importing the store) ----

const mockLogin = vi.fn();
const mockRegister = vi.fn();
const mockLogout = vi.fn();
const mockGetCurrentUser = vi.fn();
const mockMarkLoginComplete = vi.fn();

vi.mock('../services/api', () => ({
  authService: {
    login: (...args: unknown[]) => mockLogin(...args) as unknown,
    register: (...args: unknown[]) => mockRegister(...args) as unknown,
    logout: (...args: unknown[]) => mockLogout(...args) as unknown,
    getCurrentUser: (...args: unknown[]) => mockGetCurrentUser(...args) as unknown,
  },
}));

const mockClearTempAccessToken = vi.fn();
// Returns a real PurgeResult shape: logout reads `unsyncedDiscarded` off it to
// decide whether to tell the member work was discarded.
const emptyPurge = { drafts: 0, queuedChecks: 0, queuedReports: 0, queuedGeneric: 0, unsyncedDiscarded: 0 };
const mockPurgeLocalMemberData = vi.fn((_options?: unknown) => Promise.resolve({ ...emptyPurge }));
const mockReleaseHeldWorkFor = vi.fn((_member: string) => Promise.resolve());

// The purge now takes options (whose unsent skills evaluations go) and the
// module exports the sign-in release as well; the mock forwards both.
vi.mock('../utils/purgeLocalMemberData', () => ({
  purgeLocalMemberData: (options?: unknown) => mockPurgeLocalMemberData(options),
  releaseHeldWorkFor: (member: string) => mockReleaseHeldWorkFor(member),
}));

const mockReleaseDevicePush = vi.fn(() => Promise.resolve());
const mockResyncDevicePush = vi.fn(() => Promise.resolve());

vi.mock('../utils/devicePushSubscription', () => ({
  releaseDevicePushSubscription: () => mockReleaseDevicePush(),
  resyncDevicePushSubscription: () => mockResyncDevicePush(),
}));

vi.mock('../services/apiClient', () => ({
  markLoginComplete: (...args: unknown[]) => mockMarkLoginComplete(...args) as unknown,
  clearTempAccessToken: (...args: unknown[]) => mockClearTempAccessToken(...args) as unknown,
}));

const mockToastRemove = vi.fn();

vi.mock('react-hot-toast', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-hot-toast')>();
  return {
    ...actual,
    toast: Object.assign(actual.toast, {
      remove: (...args: unknown[]) => {
        mockToastRemove(...args);
      },
    }),
  };
});

// ---- Import store AFTER mocks are in place ----
import { lockedUntilFor, markSignInPending, useAuthStore } from './authStore';
import { useSchedulingStore } from '../modules/scheduling/store/schedulingStore';
import { useAdminHoursStore } from '../modules/admin-hours/store/adminHoursStore';
import { useNotificationCountStore } from '../hooks/useNotificationCount';
import { registerSessionReset } from '../utils/sessionReset';
import { useIPSecurityStore } from '../modules/ip-security/store/ipSecurityStore';
import type { IPException } from '../modules/ip-security/types';

// ---- Helpers ----

const previousMemberException: IPException = {
  id: 'ex-previous',
  ipAddress: '203.0.113.9',
  exceptionType: 'country_block',
  reason: 'Deployed overseas',
  userId: 'u-previous',
  organizationId: 'org1',
  requestedDurationDays: 7,
  validUntil: '2026-12-31T00:00:00Z',
  approvalStatus: 'approved',
  requestedBy: 'u-previous',
};

function getState() {
  return useAuthStore.getState();
}

const fakeUser = {
  id: 'u1',
  username: 'testuser',
  email: 'test@example.com',
  first_name: 'Test',
  last_name: 'User',
  full_name: 'Test User',
  organization_id: 'org1',
  timezone: 'UTC',
  roles: ['member'],
  positions: ['member'],
  rank: null,
  membership_type: 'member',
  permissions: ['events.view', 'settings.*'],
  is_active: true,
  email_verified: true,
  mfa_enabled: false,
  password_expired: false,
  must_change_password: false,
};

// ---- Tests ----

describe('authStore', () => {
  beforeEach(() => {
    // Reset the store to its initial state between tests
    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      error: null,
      loginLockouts: {},
      signOutUnconfirmed: false,
    });

    // Clear all mocks
    vi.clearAllMocks();
    mockPurgeLocalMemberData.mockResolvedValue({
      drafts: 0,
      queuedChecks: 0,
      queuedReports: 0,
      queuedGeneric: 0,
      unsyncedDiscarded: 0,
    });

    // Clear localStorage and sessionStorage
    localStorage.clear();
    sessionStorage.clear();

    // Clear any cookies from previous tests
    document.cookie = 'csrf_token=; expires=Thu, 01 Jan 1970 00:00:00 GMT; Path=/';
  });

  // ---- Initial State ----

  describe('initial state', () => {
    it('is unauthenticated with no user, no error, and not loading', () => {
      const state = getState();
      expect(state.user).toBeNull();
      expect(state.isAuthenticated).toBe(false);
      expect(state.isLoading).toBe(false);
      expect(state.error).toBeNull();
      expect(state.loginLockouts).toEqual({});
    });
  });

  // ---- login ----

  describe('login', () => {
    /** Simulate the browser processing Set-Cookie headers from a login response. */
    function simulateLoginCookies(): void {
      document.cookie = `csrf_token=${Math.random().toString(36)}; Path=/`;
    }

    it('sets has_session flag and calls loadUser on success', async () => {
      mockLogin.mockImplementation(async () => {
        simulateLoginCookies();
        return { token_type: 'bearer', expires_in: 1800 };
      });
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });

      expect(mockLogin).toHaveBeenCalledWith({ username: 'testuser', password: 'password123' });
      expect(localStorage.getItem('has_session')).toBe('1');
      expect(mockGetCurrentUser).toHaveBeenCalledWith();

      const state = getState();
      expect(state.isAuthenticated).toBe(true);
      expect(state.user).not.toBeNull();
      expect(state.user?.username).toBe('testuser');
      expect(state.isLoading).toBe(false);
      expect(state.loginLockouts).toEqual({});
    });

    it('calls markLoginComplete without tokens (cookie-only auth)', async () => {
      mockLogin.mockImplementation(async () => {
        simulateLoginCookies();
        return { token_type: 'bearer', expires_in: 1800 };
      });
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });

      expect(mockMarkLoginComplete).toHaveBeenCalledWith();
    });

    it('does not store tokens in localStorage', async () => {
      mockLogin.mockImplementation(async () => {
        simulateLoginCookies();
        return { token_type: 'bearer', expires_in: 1800 };
      });
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });

      expect(localStorage.getItem('access_token')).toBeNull();
      expect(localStorage.getItem('refresh_token')).toBeNull();
    });

    it('sets error on failure and re-throws', async () => {
      mockLogin.mockRejectedValue(new Error('Invalid credentials'));

      await expect(
        act(async () => {
          await getState().login({ username: 'bad', password: 'wrong' });
        })
      ).rejects.toThrow();

      const state = getState();
      expect(state.isLoading).toBe(false);
      expect(state.error).toBe('Invalid credentials');
      expect(state.isAuthenticated).toBe(false);
      expect(state.loginLockouts.bad?.attempts).toBe(1);
    });

    it('enforces client-side lockout after reaching threshold', async () => {
      // Simulate 5 failed attempts to trigger lockout
      mockLogin.mockRejectedValue(new Error('Invalid credentials'));

      for (let i = 0; i < 5; i++) {
        await expect(
          act(async () => {
            await getState().login({ username: 'bad', password: 'wrong' });
          })
        ).rejects.toThrow();
      }

      expect(getState().loginLockouts.bad?.attempts).toBe(5);
      expect(lockedUntilFor(getState().loginLockouts, 'bad')).not.toBeNull();

      // Next call should be blocked by client-side lockout (no throw, just sets error)
      await act(async () => {
        await getState().login({ username: 'bad', password: 'wrong' });
      });

      expect(mockLogin).toHaveBeenCalledTimes(5); // NOT called again
      expect(getState().error).toMatch(/too many failed attempts\. try again in \d+ seconds?\./i);
    });

    // W02-8 (owner decision 2026-11-05): the count is per account. At a shared
    // station, five failures for one member held the next member's sign-in
    // for up to five minutes.
    it("does not hold another account for one account's failures", async () => {
      mockLogin.mockRejectedValue(new Error('Invalid credentials'));
      for (let i = 0; i < 5; i++) {
        await expect(
          act(async () => {
            await getState().login({ username: 'review_member2', password: 'wrong' });
          })
        ).rejects.toThrow();
      }
      expect(lockedUntilFor(getState().loginLockouts, 'review_member2')).not.toBeNull();

      await expect(
        act(async () => {
          await getState().login({ username: 'review_member', password: 'wrong' });
        })
      ).rejects.toThrow();

      expect(mockLogin).toHaveBeenCalledTimes(6);
      expect(mockLogin).toHaveBeenLastCalledWith({ username: 'review_member', password: 'wrong' });
      expect(lockedUntilFor(getState().loginLockouts, 'review_member')).toBeNull();
    });

    it('counts a name the same however it is cased or padded', async () => {
      mockLogin.mockRejectedValue(new Error('Invalid credentials'));
      for (const username of ['Bad', ' bad', 'BAD ', 'bad', 'bAd']) {
        await expect(
          act(async () => {
            await getState().login({ username, password: 'wrong' });
          })
        ).rejects.toThrow();
      }

      expect(getState().loginLockouts.bad?.attempts).toBe(5);
      expect(lockedUntilFor(getState().loginLockouts, ' BAD ')).not.toBeNull();
    });

    it("waits as long as the server's Retry-After says, not the client backoff", async () => {
      // W02-2: a 429 with Retry-After: 60 showed "wait 4 seconds".
      mockLogin.mockRejectedValue({
        response: { status: 429, headers: { 'retry-after': '60' }, data: { detail: 'Too many requests.' } },
      });
      const before = Date.now();

      await expect(
        act(async () => {
          await getState().login({ username: 'bad', password: 'wrong' });
        })
      ).rejects.toThrow();

      const lockedUntil = lockedUntilFor(getState().loginLockouts, 'bad') ?? 0;
      expect(lockedUntil - before).toBeGreaterThanOrEqual(59_000);
      expect(lockedUntil - before).toBeLessThanOrEqual(61_000);
    });

    it.each([
      ['no connection', { isAxiosError: true, request: {}, code: 'ERR_NETWORK', message: 'Network Error' }],
      ['a server fault', { response: { status: 503, data: { detail: 'Unavailable' } } }],
      ['too many requests', { response: { status: 429, data: { detail: 'Too many requests.' } } }],
    ])('does not count %s as a wrong password', async (_what, failure) => {
      mockLogin.mockRejectedValue(failure);
      for (let i = 0; i < 6; i++) {
        await expect(
          act(async () => {
            await getState().login({ username: 'bad', password: 'right' });
          })
        ).rejects.toThrow();
      }

      expect(mockLogin).toHaveBeenCalledTimes(6);
      expect(getState().loginLockouts.bad?.attempts ?? 0).toBe(0);
      expect(lockedUntilFor(getState().loginLockouts, 'bad')).toBeNull();
    });

    it('persists lockout state to sessionStorage on failure', async () => {
      mockLogin.mockRejectedValue(new Error('Invalid credentials'));

      await expect(
        act(async () => {
          await getState().login({ username: 'bad', password: 'wrong' });
        })
      ).rejects.toThrow();

      const stored = sessionStorage.getItem('login_lockout');
      expect(stored).not.toBeNull();
      const parsed: unknown = JSON.parse(stored ?? '{}');
      expect(parsed).toEqual({ accounts: { bad: { attempts: 1, lockedUntil: null } } });
    });

    it('clears lockout state from sessionStorage on successful login', async () => {
      // Seed sessionStorage with prior failed attempt
      sessionStorage.setItem(
        'login_lockout',
        JSON.stringify({ accounts: { good: { attempts: 3, lockedUntil: null } } })
      );
      useAuthStore.setState({ loginLockouts: { good: { attempts: 3, lockedUntil: null } } });

      mockLogin.mockImplementation(async () => {
        simulateLoginCookies();
        return { token_type: 'bearer', expires_in: 1800 };
      });
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().login({ username: 'good', password: 'right' });
      });

      expect(sessionStorage.getItem('login_lockout')).toBeNull();
      expect(getState().loginLockouts).toEqual({});
    });

    it("resets that account's counter on its successful login, and only that account's", async () => {
      // First: a failed attempt for this account and for another one
      mockLogin.mockRejectedValue(new Error('Invalid credentials'));
      for (const username of ['good', 'other']) {
        await expect(
          act(async () => {
            await getState().login({ username, password: 'wrong' });
          })
        ).rejects.toThrow();
      }

      expect(getState().loginLockouts.good?.attempts).toBe(1);

      // Now: successful login
      mockLogin.mockImplementation(async () => {
        simulateLoginCookies();
        return { token_type: 'bearer', expires_in: 1800 };
      });
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().login({ username: 'good', password: 'right' });
      });

      expect(getState().loginLockouts.good).toBeUndefined();
      expect(getState().loginLockouts.other?.attempts).toBe(1);
    });
  });

  // ---- register ----

  describe('register', () => {
    it('sets has_session flag and loads user on success', async () => {
      mockRegister.mockResolvedValue(undefined);
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().register({
          username: 'newuser',
          email: 'new@example.com',
          password: 'securePass1',
          first_name: 'New',
          last_name: 'User',
        });
      });

      expect(mockRegister).toHaveBeenCalledWith({
        username: 'newuser',
        email: 'new@example.com',
        password: 'securePass1',
        first_name: 'New',
        last_name: 'User',
      });
      expect(localStorage.getItem('has_session')).toBe('1');
      expect(getState().isAuthenticated).toBe(true);
    });

    it('sets error on failure and re-throws', async () => {
      mockRegister.mockRejectedValue(new Error('Email already taken'));

      await expect(
        act(async () => {
          await getState().register({
            username: 'dup',
            email: 'dup@example.com',
            password: 'pass',
            first_name: 'D',
            last_name: 'U',
          });
        })
      ).rejects.toThrow();

      expect(getState().error).toBe('Email already taken');
    });
  });

  // ---- logout ----

  describe('endSessionLocally', () => {
    it('signs out in this browser without asking the server', async () => {
      // A password change has already ended the session server-side; a logout
      // request would 401 and the refresh interceptor would hard-redirect,
      // dropping the "password changed" notice (workflow review W04-1).
      localStorage.setItem('has_session', '1');
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });

      await act(async () => {
        await getState().endSessionLocally();
      });

      expect(mockLogout).not.toHaveBeenCalled();
      expect(localStorage.getItem('has_session')).toBeNull();
      expect(getState().user).toBeNull();
      expect(getState().isAuthenticated).toBe(false);
    });

    it('releases this device’s push subscription (NOTIF2-16)', async () => {
      mockReleaseDevicePush.mockClear();
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });

      await act(async () => {
        await getState().endSessionLocally();
      });

      expect(mockReleaseDevicePush).toHaveBeenCalledExactlyOnceWith();
    });

    it('answers with what it discarded, and with null when that was nothing', async () => {
      const purge = { drafts: 0, queuedChecks: 2, queuedReports: 0, unsyncedDiscarded: 2 };
      mockPurgeLocalMemberData.mockResolvedValueOnce(purge as never);

      await expect(getState().endSessionLocally()).resolves.toEqual(purge);
      await expect(getState().endSessionLocally()).resolves.toBeNull();
    });

    it('removes open notices, which can name other members, before the next member signs in', async () => {
      // An error notice stays until it is closed, and the toaster outlives the
      // session: a failed election package's recipients would otherwise be on
      // screen for whoever sits down next at a shared station computer.
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });
      mockToastRemove.mockClear();

      await act(async () => {
        await getState().endSessionLocally();
      });

      expect(mockToastRemove).toHaveBeenCalledWith();
    });

    it('drops the unread badge, which belongs to the member signing out', async () => {
      // On a shared station device the next member otherwise sees this one's
      // count until their first poll answers, and for good if it fails.
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });
      useNotificationCountStore.getState().setUnreadCount(5);

      await act(async () => {
        await getState().endSessionLocally();
      });

      expect(useNotificationCountStore.getState().unreadCount).toBe(0);
    });

    it('drops the signing-out member’s IP exceptions', async () => {
      // On a shared terminal the next member opened My IP Exceptions and read
      // the previous member's addresses and justifications.
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });
      useIPSecurityStore.setState({ myExceptions: [previousMemberException] });

      await act(async () => {
        await getState().endSessionLocally();
      });

      expect(useIPSecurityStore.getState().myExceptions).toEqual([]);
    });
  });

  describe('unsent skills evaluations at sign-out (owner decision 2026-11-01)', () => {
    beforeEach(() => {
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });
      mockLogout.mockResolvedValue(undefined);
    });

    it('an interactive sign-out deletes the signing-out examiner’s own', async () => {
      await act(async () => {
        await getState().logout();
      });

      expect(mockPurgeLocalMemberData).toHaveBeenCalledWith({ discardSkillsFor: 'u1' });
    });

    it('an automatic sign-out keeps them for the examiner', async () => {
      await act(async () => {
        await getState().logout({ automatic: true });
      });

      expect(mockPurgeLocalMemberData).toHaveBeenCalledWith({ discardSkillsFor: null });
    });

    it('a session ended without asking keeps them too', async () => {
      await act(async () => {
        await getState().endSessionLocally();
      });

      expect(mockPurgeLocalMemberData).toHaveBeenCalledWith(undefined);
    });
  });

  describe('logout', () => {
    it('calls authService.logout, clears localStorage flags, and resets state', async () => {
      localStorage.setItem('has_session', '1');
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });

      mockLogout.mockResolvedValue(undefined);

      await act(async () => {
        await getState().logout();
      });

      expect(mockLogout).toHaveBeenCalledWith();
      expect(localStorage.getItem('has_session')).toBeNull();
      // Legacy tokens are also cleaned up
      expect(localStorage.getItem('access_token')).toBeNull();
      expect(localStorage.getItem('refresh_token')).toBeNull();

      const state = getState();
      expect(state.user).toBeNull();
      expect(state.isAuthenticated).toBe(false);
      expect(state.error).toBeNull();
    });

    it('clears temporary access token on logout', async () => {
      localStorage.setItem('has_session', '1');
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });

      mockLogout.mockResolvedValue(undefined);

      await act(async () => {
        await getState().logout();
      });

      expect(mockClearTempAccessToken).toHaveBeenCalledWith();
    });

    it('clears session even when authService.logout throws', async () => {
      vi.useFakeTimers();
      try {
        localStorage.setItem('has_session', '1');
        useAuthStore.setState({ user: fakeUser, isAuthenticated: true });

        mockLogout.mockRejectedValue(new Error('Network error'));

        await act(async () => {
          const done = getState().logout();
          await vi.runAllTimersAsync();
          await done;
        });

        expect(localStorage.getItem('has_session')).toBeNull();
        expect(getState().isAuthenticated).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  // FE3-34-2: the server clears the httpOnly auth cookies only on a successful
  // logout, so a failure left the previous member's session live behind a
  // login screen. Retry, then block the screen instead of pretending.
  describe('logout that the server does not confirm', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      mockLogout.mockReset();
      localStorage.setItem('has_session', '1');
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true, signOutUnconfirmed: false });
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    async function runLogout() {
      await act(async () => {
        const done = getState().logout();
        await vi.runAllTimersAsync();
        await done;
      });
    }

    it('retries and succeeds without blocking anything', async () => {
      mockLogout.mockRejectedValueOnce(new Error('Network error')).mockResolvedValueOnce(undefined);

      await runLogout();

      expect(mockLogout).toHaveBeenCalledTimes(2);
      expect(getState().signOutUnconfirmed).toBe(false);
      expect(localStorage.getItem('sign_out_unconfirmed')).toBeNull();
    });

    it('gives up after three attempts and says sign-out is unconfirmed', async () => {
      mockLogout.mockRejectedValue({ response: { status: 503, data: {} } });

      await runLogout();

      expect(mockLogout).toHaveBeenCalledTimes(3);
      expect(getState().isAuthenticated).toBe(false);
      expect(getState().signOutUnconfirmed).toBe(true);
      // Survives a reload, so a refreshed tab cannot show a login screen over
      // a session that is still live.
      expect(localStorage.getItem('sign_out_unconfirmed')).toBe('1');
    });

    it('treats a 401 as confirmed: there is no live session to end', async () => {
      mockLogout.mockRejectedValue({ response: { status: 401, data: {} } });

      await runLogout();

      expect(mockLogout).toHaveBeenCalledTimes(1);
      expect(getState().signOutUnconfirmed).toBe(false);
    });

    it('clears the block once a retry is confirmed', async () => {
      mockLogout.mockRejectedValue(new Error('Network error'));
      await runLogout();
      expect(getState().signOutUnconfirmed).toBe(true);

      mockLogout.mockReset();
      mockLogout.mockResolvedValue(undefined);
      await act(async () => {
        await getState().retrySignOut();
      });

      expect(getState().signOutUnconfirmed).toBe(false);
      expect(localStorage.getItem('sign_out_unconfirmed')).toBeNull();
    });

    it.each([
      ['the idle timer', { automatic: true }, [{ automatic: true }]],
      ['the member', undefined, []],
    ])('retries a sign-out by %s as the same kind', async (_who, options, sent) => {
      mockLogout.mockReset();
      mockLogout.mockRejectedValue(new Error('offline'));
      await act(async () => {
        const leaving = getState().logout(options);
        await vi.runAllTimersAsync();
        await leaving;
      });
      expect(getState().signOutUnconfirmed).toBe(true);

      mockLogout.mockReset();
      mockLogout.mockResolvedValue(undefined);
      await act(async () => {
        await getState().retrySignOut();
      });

      expect(mockLogout.mock.calls).toEqual([sent]);
      expect(getState().signOutUnconfirmed).toBe(false);
    });
  });

  // ---- loadUser ----

  describe('loadUser', () => {
    it('returns early and sets unauthenticated when no session flag', async () => {
      await act(async () => {
        await getState().loadUser();
      });

      expect(mockGetCurrentUser).not.toHaveBeenCalled();
      expect(getState().isAuthenticated).toBe(false);
      expect(getState().user).toBeNull();
    });

    it('fetches user data when has_session flag is set', async () => {
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockGetCurrentUser).toHaveBeenCalledWith();

      const state = getState();
      expect(state.isAuthenticated).toBe(true);
      expect(state.user).not.toBeNull();
      expect(state.user?.id).toBe('u1');
      expect(state.isLoading).toBe(false);
    });

    it('keeps open notices when it refreshes the member already signed in', async () => {
      // loadUser also runs after a profile save: the error that save raised
      // must still be on screen afterwards.
      localStorage.setItem('has_session', '1');
      localStorage.setItem('device_member_id', 'u1');
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      await act(async () => {
        await getState().loadUser();
      });
      mockToastRemove.mockClear();

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockToastRemove).not.toHaveBeenCalled();
    });

    it('removes open notices when another tab signed in as someone else', async () => {
      // The other tab rewrites the device record before this tab refreshes,
      // so the record already names the new member: only this tab knows its
      // notices were raised for the previous one.
      localStorage.setItem('has_session', '1');
      localStorage.setItem('device_member_id', 'someone-else');
      mockGetCurrentUser.mockResolvedValue({ ...fakeUser, id: 'someone-else' });
      await act(async () => {
        await getState().loadUser();
      });
      localStorage.setItem('device_member_id', 'u1');
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      mockToastRemove.mockClear();

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockToastRemove).toHaveBeenCalledWith();
    });

    it('removes open notices when a different member is now signed in', async () => {
      localStorage.setItem('has_session', '1');
      localStorage.setItem('device_member_id', 'someone-else');
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      mockToastRemove.mockClear();

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockToastRemove).toHaveBeenCalledWith();
    });

    it('migrates legacy access_token to has_session flag', async () => {
      localStorage.setItem('access_token', 'legacy-token');
      localStorage.setItem('refresh_token', 'legacy-refresh');
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().loadUser();
      });

      // Legacy tokens cleaned up
      expect(localStorage.getItem('access_token')).toBeNull();
      expect(localStorage.getItem('refresh_token')).toBeNull();
      // Session flag set for migration
      expect(localStorage.getItem('has_session')).toBe('1');
      // User loaded successfully
      expect(mockGetCurrentUser).toHaveBeenCalledWith();
      expect(getState().isAuthenticated).toBe(true);
    });

    it('clears the session and purges device data when the server rejects it', async () => {
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockRejectedValue({ response: { status: 401 }, isAxiosError: true });

      await act(async () => {
        await getState().loadUser();
      });

      expect(localStorage.getItem('has_session')).toBeNull();
      expect(mockPurgeLocalMemberData).toHaveBeenCalled();
      expect(getState().isAuthenticated).toBe(false);
      expect(getState().user).toBeNull();
    });

    // Regression guard: purging local member data (offline shift-report
    // drafts, equipment-check queues) must only happen on a *confirmed*
    // auth failure. A transient error (offline, timeout, backend 5xx) does
    // not mean the session is invalid, and silently discarding queued work
    // on one of those — with no loss notice shown — is the defect this
    // guards against.
    it('purges local member data on a confirmed 401', async () => {
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockRejectedValue(Object.assign(new Error('Unauthorized'), { response: { status: 401 } }));

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockPurgeLocalMemberData).toHaveBeenCalledTimes(1);
    });

    it('purges local member data on a confirmed 403', async () => {
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockRejectedValue(Object.assign(new Error('Forbidden'), { response: { status: 403 } }));

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockPurgeLocalMemberData).toHaveBeenCalledTimes(1);
    });

    it('does NOT purge local member data on a network/timeout error', async () => {
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockRejectedValue(new Error('Network Error'));

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
      // Still reports as unauthenticated for this load — the session state
      // is unknown, but queued offline work must survive to sync later.
      expect(getState().isAuthenticated).toBe(false);
    });

    it('does NOT purge local member data on a backend 500', async () => {
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockRejectedValue(
        Object.assign(new Error('Internal Server Error'), { response: { status: 500 } })
      );

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
    });

    // Owner decision 2026-12-26: opening the app in a dead spot keeps the
    // member signed in. Only the server can end the session.
    describe('when the check gets no answer', () => {
      const httpError = (status: number) => Object.assign(new Error(`HTTP ${status}`), { response: { status } });

      beforeEach(() => {
        localStorage.setItem('has_session', '1');
        useAuthStore.setState({ user: null, isAuthenticated: false, sessionCheckBlocked: null });
      });

      it.each([
        ['no connection', new Error('Network Error'), 'no-signal'],
        ['a server fault', httpError(500), 'server'],
        ['a gateway timeout', httpError(504), 'server'],
        ['a rate limit', httpError(429), 'busy'],
      ])('keeps the session after %s', async (_name, error, reason) => {
        mockGetCurrentUser.mockRejectedValue(error);
        await act(async () => {
          await getState().loadUser();
        });
        expect(localStorage.getItem('has_session')).toBe('1');
        expect(getState().sessionCheckBlocked).toBe(reason);
        expect(getState().isAuthenticated).toBe(false);
        expect(getState().isLoading).toBe(false);
      });

      it.each([401, 403, 404])('ends the session when the server answers %i', async (status) => {
        useAuthStore.setState({ sessionCheckBlocked: 'no-signal' });
        mockGetCurrentUser.mockRejectedValue(httpError(status));
        await act(async () => {
          await getState().loadUser();
        });
        expect(localStorage.getItem('has_session')).toBeNull();
        expect(getState().sessionCheckBlocked).toBeNull();
      });

      it('signs the member back in once a check gets through', async () => {
        useAuthStore.setState({ sessionCheckBlocked: 'no-signal' });
        mockGetCurrentUser.mockResolvedValue(fakeUser);
        await act(async () => {
          await getState().loadUser();
        });
        expect(getState().isAuthenticated).toBe(true);
        expect(getState().sessionCheckBlocked).toBeNull();
      });

      it('leaves a member who is already on screen where they are', async () => {
        useAuthStore.setState({ user: fakeUser, isAuthenticated: true });
        mockGetCurrentUser.mockRejectedValue(new Error('Network Error'));
        await act(async () => {
          await getState().loadUser();
        });
        expect(getState().user).toEqual(fakeUser);
        expect(getState().isAuthenticated).toBe(true);
        // Still recorded, so the profile is fetched again once there is signal.
        expect(getState().sessionCheckBlocked).toBe('no-signal');
      });

      it('does not bring back a session that a failed refresh already ended', async () => {
        mockGetCurrentUser.mockImplementation(() => {
          localStorage.removeItem('has_session');
          return Promise.reject(new Error('Network Error'));
        });
        await act(async () => {
          await getState().loadUser();
        });
        expect(localStorage.getItem('has_session')).toBeNull();
        expect(getState().sessionCheckBlocked).toBeNull();
      });

      it('still fails a sign-in that could not load the member', async () => {
        markSignInPending();
        mockGetCurrentUser.mockRejectedValue(new Error('Network Error'));
        await act(async () => {
          await getState().loadUser();
        });
        expect(localStorage.getItem('has_session')).toBeNull();
        expect(getState().sessionCheckBlocked).toBeNull();
        // Consumed by a sign-in that works, so no later test starts mid-sign-in.
        localStorage.setItem('has_session', '1');
        mockGetCurrentUser.mockResolvedValue(fakeUser);
        await act(async () => {
          await getState().loadUser();
        });
      });
    });
  });

  // ---- checkPermission ----

  describe('what a refresh does to the page already open', () => {
    const answer = (id: string) => ({ id, username: 'user', permissions: [], roles: [], positions: [] });

    const refresh = async (shown: string | null, deviceMember: string, answered: string) => {
      const reset = vi.fn();
      const unregister = registerSessionReset(reset);
      localStorage.setItem('has_session', '1');
      localStorage.setItem('device_member_id', deviceMember);
      useAuthStore.setState({ user: shown ? (answer(shown) as never) : null });
      useSchedulingStore.setState({ settingsLoaded: true });
      useNotificationCountStore.getState().setUnreadCount(3);
      mockGetCurrentUser.mockResolvedValue(answer(answered));
      try {
        await useAuthStore.getState().loadUser();
      } finally {
        unregister();
      }
      return reset;
    };

    it('keeps its data when the same member is still signed in', async () => {
      const reset = await refresh('u1', 'u1', 'u1');
      expect(reset).not.toHaveBeenCalled();
      expect(useSchedulingStore.getState().settingsLoaded).toBe(true);
      expect(useNotificationCountStore.getState().unreadCount).toBe(3);
    });

    it.each([
      ['another member is signed in', 'u1', 'u1', 'u2'],
      ['another tab has already recorded the new member', 'u1', 'u2', 'u2'],
      ['nobody was loaded in this tab', null, 'u1', 'u1'],
    ])('clears it when %s', async (_name, shown, deviceMember, answered) => {
      const reset = await refresh(shown, deviceMember, answered);
      expect(reset).toHaveBeenCalledTimes(1);
      expect(useSchedulingStore.getState().settingsLoaded).toBe(false);
      expect(useNotificationCountStore.getState().unreadCount).toBe(0);
    });
  });

  describe('checkPermission', () => {
    it('returns false when user is null', () => {
      expect(getState().checkPermission('events.view')).toBe(false);
    });

    it('returns true for global wildcard "*"', () => {
      useAuthStore.setState({ user: { ...fakeUser, permissions: ['*'] } });
      expect(getState().checkPermission('anything.here')).toBe(true);
    });

    it('returns true for module wildcard (e.g. "settings.*" matches "settings.manage")', () => {
      useAuthStore.setState({ user: { ...fakeUser, permissions: ['settings.*'] } });
      expect(getState().checkPermission('settings.manage')).toBe(true);
      expect(getState().checkPermission('settings.view')).toBe(true);
    });

    it('returns true for exact match', () => {
      useAuthStore.setState({ user: { ...fakeUser, permissions: ['events.view'] } });
      expect(getState().checkPermission('events.view')).toBe(true);
    });

    it('returns false when permission does not match', () => {
      useAuthStore.setState({ user: { ...fakeUser, permissions: ['events.view'] } });
      expect(getState().checkPermission('events.edit')).toBe(false);
    });

    it('returns false when user has no permissions array', () => {
      useAuthStore.setState({
        user: { ...fakeUser, permissions: undefined } as unknown as typeof fakeUser,
      });
      expect(getState().checkPermission('events.view')).toBe(false);
    });

    it('module wildcard does not match permissions without a dot', () => {
      useAuthStore.setState({ user: { ...fakeUser, permissions: ['settings.*'] } });
      expect(getState().checkPermission('admin')).toBe(false);
    });
  });

  // ---- hasRole ----

  describe('hasRole', () => {
    it('returns true when role is in roles array', () => {
      useAuthStore.setState({ user: { ...fakeUser, roles: ['admin', 'member'], positions: [] } });
      expect(getState().hasRole('admin')).toBe(true);
    });

    it('returns true when role is in positions array', () => {
      useAuthStore.setState({ user: { ...fakeUser, roles: [], positions: ['captain'] } });
      expect(getState().hasRole('captain')).toBe(true);
    });

    it('returns false when role is in neither array', () => {
      useAuthStore.setState({ user: { ...fakeUser, roles: ['member'], positions: ['member'] } });
      expect(getState().hasRole('admin')).toBe(false);
    });

    it('returns false when user is null', () => {
      expect(getState().hasRole('admin')).toBe(false);
    });
  });

  // ---- hasPosition ----

  describe('hasPosition', () => {
    it('returns true when position is found', () => {
      useAuthStore.setState({ user: { ...fakeUser, positions: ['captain', 'lieutenant'] } });
      expect(getState().hasPosition('captain')).toBe(true);
    });

    it('returns false when position is not found', () => {
      useAuthStore.setState({ user: { ...fakeUser, positions: ['member'] } });
      expect(getState().hasPosition('captain')).toBe(false);
    });

    it('returns false when user is null', () => {
      expect(getState().hasPosition('captain')).toBe(false);
    });
  });

  // ---- clearError ----

  describe('clearError', () => {
    it('sets error to null', () => {
      useAuthStore.setState({ error: 'Something bad' });
      getState().clearError();
      expect(getState().error).toBeNull();
    });
  });

  // ---- device ownership boundary ----

  describe('department settings at the account boundary', () => {
    it('drops the cached scheduling settings on logout', async () => {
      // The scheduling store caches department-wide settings once per session
      // and short-circuits on `settingsLoaded`. On a shared station computer
      // the session outlives the member, so without this the next person —
      // possibly from another department — read the previous one's call
      // types and signup window until the tab was reloaded.
      useSchedulingStore.setState({
        settingsLoaded: true,
        callTypeLabels: { fire: 'Structure Fire' },
        platoonsEnabled: true,
      });

      await act(async () => {
        await getState().logout();
      });

      expect(useSchedulingStore.getState().settingsLoaded).toBe(false);
      expect(useSchedulingStore.getState().callTypeLabels).toEqual({});
      expect(useSchedulingStore.getState().platoonsEnabled).toBe(false);
    });
  });

  // App review B27 pass 7 (FE2-18, FE2-19).
  describe('session teardown when a reset fails, and the badge at sign-in', () => {
    it('still signs the member out when a registered reset throws', async () => {
      // A reset that throws used to abort the teardown before the user was
      // cleared, leaving the member signed in on this device.
      useAuthStore.setState({ user: fakeUser, isAuthenticated: true });
      useNotificationCountStore.getState().setUnreadCount(4);
      const unregister = registerSessionReset(() => {
        throw new Error('broken reset');
      });

      let thrown: unknown = null;
      try {
        await act(async () => {
          await getState()
            .endSessionLocally()
            .catch((error: unknown) => {
              thrown = error;
            });
        });
      } finally {
        unregister();
      }

      expect(getState().user).toBeNull();
      expect(getState().isAuthenticated).toBe(false);
      expect(useNotificationCountStore.getState().unreadCount).toBe(0);
      // Still loud: the failure reaches the caller once the member is out.
      expect(thrown).toBeInstanceOf(Error);
    });

    it('finishes clearing the device at sign-in when a registered reset throws', async () => {
      useNotificationCountStore.getState().setUnreadCount(7);
      mockReleaseHeldWorkFor.mockClear();
      const unregister = registerSessionReset(() => {
        throw new Error('broken reset');
      });

      mockLogin.mockResolvedValue({ token_type: 'bearer', expires_in: 1800 });
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      try {
        await act(async () => {
          await getState()
            .login({ username: 'testuser', password: 'password123' })
            .catch(() => undefined);
        });
      } finally {
        unregister();
      }

      expect(useNotificationCountStore.getState().unreadCount).toBe(0);
      expect(mockReleaseHeldWorkFor).toHaveBeenCalledWith(fakeUser.id);
    });

    it("drops the previous member's unread badge when a member signs in", async () => {
      // An expired session replaced by a new sign-in never runs logout().
      useNotificationCountStore.getState().setUnreadCount(7);

      mockLogin.mockResolvedValue({ token_type: 'bearer', expires_in: 1800 });
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });

      expect(useNotificationCountStore.getState().unreadCount).toBe(0);
    });
  });

  describe('scheduling state at the sign-in boundary', () => {
    it('resets the scheduling store when a member signs in', async () => {
      // A session that expires and is replaced by another member signing in
      // never calls logout(), so logout alone leaves the previous
      // department's data readable in the same tab.
      useSchedulingStore.setState({ settingsLoaded: true, membersLoaded: true });

      mockLogin.mockResolvedValue({ token_type: 'bearer', expires_in: 1800 });
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });

      expect(useSchedulingStore.getState().settingsLoaded).toBe(false);
      expect(useSchedulingStore.getState().membersLoaded).toBe(false);
    });

    it('drops the previous member’s IP exceptions when a member signs in', async () => {
      // An expired session replaced by a new sign-in never runs logout().
      useIPSecurityStore.setState({ myExceptions: [previousMemberException] });

      mockLogin.mockResolvedValue({ token_type: 'bearer', expires_in: 1800 });
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });

      expect(useIPSecurityStore.getState().myExceptions).toEqual([]);
    });
  });

  // App review B15 pass 7: the admin-hours store kept the previous member's
  // summary and entries, rejection reasons included, and showed them to the
  // next member signing in on the same tab.
  describe('admin hours at the account boundary', () => {
    const seedHours = () =>
      useAdminHoursStore.setState({
        mySummary: { totalApprovedHours: 12 } as never,
        myEntries: [{ id: 'e-1', rejectionReason: 'Not on the roster' }] as never,
        myEntriesTotal: 1,
        allEntries: [{ id: 'e-2' }] as never,
        activeSession: { id: 's-1' } as never,
        pendingCount: 3,
      });

    const hoursState = () => {
      const s = useAdminHoursStore.getState();
      return {
        mySummary: s.mySummary,
        myEntries: s.myEntries,
        myEntriesTotal: s.myEntriesTotal,
        allEntries: s.allEntries,
        activeSession: s.activeSession,
        pendingCount: s.pendingCount,
      };
    };
    const cleared = {
      mySummary: null,
      myEntries: [],
      myEntriesTotal: 0,
      allEntries: [],
      activeSession: null,
      pendingCount: 0,
    };

    it("drops the previous member's hours on logout", async () => {
      seedHours();
      await act(async () => {
        await getState().logout();
      });
      expect(hoursState()).toEqual(cleared);
    });

    it("drops the previous member's hours when a member signs in", async () => {
      seedHours();
      mockLogin.mockResolvedValue({ token_type: 'bearer', expires_in: 1800 });
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });
      expect(hoursState()).toEqual(cleared);
    });
  });

  describe('offline data at the account boundary', () => {
    /** Simulate the browser processing Set-Cookie headers from a login response. */
    function simulateLoginCookies(): void {
      document.cookie = `csrf_token=${Math.random().toString(36)}; Path=/`;
    }

    async function signIn(): Promise<void> {
      mockLogin.mockImplementation(async () => {
        simulateLoginCookies();
        return { token_type: 'bearer', expires_in: 1800 };
      });
      mockGetCurrentUser.mockResolvedValue(fakeUser);
      await act(async () => {
        await getState().login({ username: 'testuser', password: 'password123' });
      });
    }

    it('discards the previous member’s work when a different member signs in', async () => {
      // Shift-report drafts and the equipment-check queue live in the browser
      // profile, and only logout cleared them. A station laptop whose session
      // ended without one — a crash, a closed lid — handed the next member
      // everything the last one had queued, to sync under their own name.
      localStorage.setItem('device_member_id', 'someone-else');

      await signIn();

      expect(mockPurgeLocalMemberData).toHaveBeenCalled();
      expect(localStorage.getItem('device_member_id')).toBe('u1');
    });

    it('hands the member signing in the evaluations held for them, after the purge', async () => {
      localStorage.setItem('device_member_id', 'someone-else');

      await signIn();

      expect(mockReleaseHeldWorkFor).toHaveBeenCalledWith('u1');
      const purgedAt = mockPurgeLocalMemberData.mock.invocationCallOrder[0] ?? Infinity;
      const releasedAt = mockReleaseHeldWorkFor.mock.invocationCallOrder[0] ?? -Infinity;
      expect(purgedAt).toBeLessThan(releasedAt);
    });

    it('keeps a member’s own queued work when they sign back in', async () => {
      localStorage.setItem('device_member_id', 'u1');

      await signIn();

      expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
    });

    it('purges on a sign-in to a device whose owner was never recorded', async () => {
      // Provenance is unknown, so it cannot be handed to the person signing
      // in. This is the one-time cost of the upgrade to owner tracking.
      await signIn();

      expect(mockPurgeLocalMemberData).toHaveBeenCalled();
    });

    it('purges on an OAuth sign-in to a device whose owner was never recorded', async () => {
      // The OAuth callback is a *sign-in* that arrives through loadUser, and
      // the provider redirect reloaded the app — so the store's own
      // sign-in flag is gone and the claim would otherwise read this as a
      // refresh. On a device with no recorded owner, which is every device the
      // first time this ships, that hands the previous member's drafts and
      // queued submissions to whoever signs in with Google next.
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        markSignInPending();
        await getState().loadUser();
      });

      expect(mockPurgeLocalMemberData).toHaveBeenCalled();
      expect(localStorage.getItem('device_member_id')).toBe('u1');
    });

    it('leaves a live session’s own work alone across a page reload', async () => {
      // The counterpart to the case above: a member already signed in when
      // this shipped must not lose their drafts to the first refresh.
      localStorage.setItem('has_session', '1');
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockPurgeLocalMemberData).not.toHaveBeenCalled();
      expect(localStorage.getItem('device_member_id')).toBe('u1');
    });

    it('revokes the previous member’s push subscription when a different member signs in', async () => {
      // The server files a subscription under whoever registered it, so the
      // last member's notifications kept reaching this device after they left.
      localStorage.setItem('device_member_id', 'someone-else');

      await signIn();

      expect(mockReleaseDevicePush).toHaveBeenCalledExactlyOnceWith();
      expect(mockResyncDevicePush).not.toHaveBeenCalled();
    });

    it('re-registers a member’s own push subscription when they sign back in', async () => {
      localStorage.setItem('device_member_id', 'u1');

      await signIn();

      expect(mockResyncDevicePush).toHaveBeenCalledExactlyOnceWith();
      expect(mockReleaseDevicePush).not.toHaveBeenCalled();
    });

    it('leaves push alone across a page reload of a live session', async () => {
      // A reload is not a sign-in: re-registering on every load would write
      // an audit event each time for nothing.
      localStorage.setItem('has_session', '1');
      localStorage.setItem('device_member_id', 'u1');
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockReleaseDevicePush).not.toHaveBeenCalled();
      expect(mockResyncDevicePush).not.toHaveBeenCalled();
    });

    it('purges on a reload when the recorded owner is a different member', async () => {
      localStorage.setItem('has_session', '1');
      localStorage.setItem('device_member_id', 'someone-else');
      mockGetCurrentUser.mockResolvedValue(fakeUser);

      await act(async () => {
        await getState().loadUser();
      });

      expect(mockPurgeLocalMemberData).toHaveBeenCalled();
    });
  });
});
