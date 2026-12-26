import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';

const mockGetCurrentUser = vi.fn();
vi.mock('../services/api', () => ({
  authService: { getCurrentUser: () => mockGetCurrentUser() as unknown },
}));
vi.mock('../utils/purgeLocalMemberData', () => ({
  purgeLocalMemberData: () => Promise.resolve({ unsyncedDiscarded: 0 }),
  releaseHeldWorkFor: () => Promise.resolve(),
}));

import { ProtectedRoute } from './ProtectedRoute';
import { SESSION_CHECK_RETRY_MS } from '../constants/config';
import { useAuthStore } from '../stores/authStore';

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
    useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false, sessionCheckBlocked: null });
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
});
