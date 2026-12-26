import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockGetCurrentUser = vi.fn();
vi.mock('../services/api', () => ({
  authService: { getCurrentUser: (...args: unknown[]) => mockGetCurrentUser(...args) as unknown },
}));
vi.mock('../utils/purgeLocalMemberData', () => ({
  purgeLocalMemberData: () => Promise.resolve({ unsyncedDiscarded: 0 }),
  releaseHeldWorkFor: () => Promise.resolve(),
}));

import { ProtectedRoute } from './ProtectedRoute';
import { SESSION_CHECK_RETRY_MS } from '../constants/config';
import { useAuthStore } from '../stores/authStore';
import { BACKGROUND_REQUEST_CONFIG } from '../utils/backgroundRequest';
import { useSessionCheckRetry } from '../hooks/useSessionCheckRetry';

const member = { id: 'u1', username: 'alex', permissions: [], roles: [], positions: [] };
const unauthorized = Object.assign(new Error('Unauthorized'), { response: { status: 401 } });

const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

const openApp = async () => {
  render(
    <MemoryRouter initialEntries={['/events']}>
      <Routes>
        <Route
          path="/events"
          element={
            <ProtectedRoute>
              <div>Events page</div>
            </ProtectedRoute>
          }
        />
        <Route path="/login" element={<div>Sign-in page</div>} />
      </Routes>
    </MemoryRouter>
  );
  await flush();
};

describe('opening the app without signal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockGetCurrentUser.mockReset();
    mockGetCurrentUser.mockRejectedValue(new Error('Network Error'));
    localStorage.setItem('has_session', '1');
    useAuthStore.setState({
      user: null,
      isAuthenticated: false,
      isLoading: false,
      sessionCheckBlocked: null,
      sessionCheckRetryAt: 0,
      unattendedSince: null,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('says there is no signal instead of asking for a sign-in, and checks once', async () => {
    await openApp();
    expect(screen.getByRole('heading', { name: 'No signal' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('You are still signed in');
    expect(screen.queryByText('Sign-in page')).not.toBeInTheDocument();
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);
  });

  it('replaces the app layout, so the skip link has exactly one target', async () => {
    render(
      <MemoryRouter>
        <ProtectedRoute>
          <main id="main-content">
            <ProtectedRoute>
              <div>Events page</div>
            </ProtectedRoute>
          </main>
        </ProtectedRoute>
      </MemoryRouter>
    );
    await flush();
    expect(screen.getByRole('heading', { name: 'No signal' })).toBeInTheDocument();
    expect(document.querySelectorAll('#main-content')).toHaveLength(1);

    mockGetCurrentUser.mockResolvedValue(member);
    await flush(SESSION_CHECK_RETRY_MS);
    expect(screen.getByText('Events page')).toBeInTheDocument();
    expect(document.querySelectorAll('#main-content')).toHaveLength(1);
  });

  it('opens the page that was asked for once a timed check gets through', async () => {
    await openApp();
    mockGetCurrentUser.mockResolvedValue(member);
    await flush(SESSION_CHECK_RETRY_MS);
    expect(screen.getByText('Events page')).toBeInTheDocument();
  });

  it('checks as soon as the device reports a connection', async () => {
    await openApp();
    mockGetCurrentUser.mockResolvedValue(member);
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(screen.getByText('Events page')).toBeInTheDocument();
  });

  it('keeps the message and the focused button in place while it checks', async () => {
    await openApp();
    const button = screen.getByRole('button', { name: 'Try again' });
    button.focus();
    mockGetCurrentUser.mockReturnValue(new Promise(() => undefined));
    fireEvent.click(button);
    await flush();
    expect(screen.getByRole('button', { name: 'Checking…' })).toHaveFocus();
    expect(screen.getByRole('heading', { name: 'No signal' })).toBeInTheDocument();
    await flush(SESSION_CHECK_RETRY_MS * 2);
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(2);
  });

  it('asks for a sign-in once the server refuses the session', async () => {
    await openApp();
    mockGetCurrentUser.mockRejectedValue(unauthorized);
    await flush(SESSION_CHECK_RETRY_MS);
    expect(screen.getByText('Sign-in page')).toBeInTheDocument();
  });

  it('does not call a server fault a lack of signal', async () => {
    mockGetCurrentUser.mockRejectedValue(Object.assign(new Error('Bad'), { response: { status: 502 } }));
    await openApp();
    expect(screen.getByRole('heading', { name: 'The Logbook is not responding' })).toBeInTheDocument();
  });

  it('does not count its own checks as somebody using the app', async () => {
    const openedAt = Date.now();
    await openApp();
    expect(mockGetCurrentUser).toHaveBeenLastCalledWith();
    await flush(SESSION_CHECK_RETRY_MS);
    expect(mockGetCurrentUser).toHaveBeenLastCalledWith(BACKGROUND_REQUEST_CONFIG);

    mockGetCurrentUser.mockResolvedValue(member);
    await flush(SESSION_CHECK_RETRY_MS);
    expect(screen.getByText('Events page')).toBeInTheDocument();
    expect(useAuthStore.getState().unattendedSince).toBe(openedAt);
  });

  it('counts pressing Try again as somebody using the app', async () => {
    await openApp();
    mockGetCurrentUser.mockResolvedValue(member);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await flush();
    expect(mockGetCurrentUser).toHaveBeenLastCalledWith();
    expect(useAuthStore.getState().unattendedSince).toBeNull();
  });

  it('makes no request of any kind before a rate limit has passed', async () => {
    mockGetCurrentUser.mockRejectedValue(
      Object.assign(new Error('Busy'), { response: { status: 429, headers: { 'retry-after': '60' } } })
    );
    await openApp();
    expect(screen.getByRole('heading', { name: 'The Logbook is busy' })).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    mockGetCurrentUser.mockResolvedValue(member);
    await flush(55_000);
    window.dispatchEvent(new Event('online'));
    document.dispatchEvent(new Event('visibilitychange'));
    await flush();
    expect(mockGetCurrentUser).toHaveBeenCalledTimes(1);

    await flush(SESSION_CHECK_RETRY_MS);
    expect(screen.getByText('Events page')).toBeInTheDocument();
  });
});

describe('a member already on screen whose profile could not be refreshed', () => {
  let mounts = 0;
  const Layout = () => {
    useSessionCheckRetry();
    useEffect(() => {
      mounts += 1;
    }, []);
    return <div>Page</div>;
  };

  it('refreshes it when the signal returns, without unmounting the page', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mounts = 0;
    localStorage.setItem('has_session', '1');
    mockGetCurrentUser.mockReset();
    mockGetCurrentUser.mockResolvedValue({ ...member, mfa_enrollment_required: true });
    await act(() => useAuthStore.getState().loadUser());
    render(
      <MemoryRouter initialEntries={['/account']}>
        <Routes>
          <Route
            path="/account"
            element={
              <ProtectedRoute>
                <Layout />
              </ProtectedRoute>
            }
          />
        </Routes>
      </MemoryRouter>
    );

    // Two-factor is set up, and the refresh that follows is lost.
    mockGetCurrentUser.mockRejectedValue(new Error('Network Error'));
    await act(() => useAuthStore.getState().loadUser());
    expect(useAuthStore.getState().user?.mfa_enrollment_required).toBe(true);
    expect(screen.getByText('Page')).toBeInTheDocument();

    mockGetCurrentUser.mockResolvedValue({ ...member, mfa_enrollment_required: false });
    window.dispatchEvent(new Event('online'));
    await flush();
    expect(useAuthStore.getState().user?.mfa_enrollment_required).toBe(false);
    expect(mounts).toBe(1);
    vi.useRealTimers();
    vi.restoreAllMocks();
    localStorage.clear();
  });
});
