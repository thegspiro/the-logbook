import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  claim: vi.fn(),
  claimed: vi.fn(),
  approve: vi.fn(),
  passkeyOptions: vi.fn(),
  sessions: vi.fn(),
  endSession: vi.fn(),
}));
const auth = vi.hoisted(() => ({
  state: {
    user: null as Record<string, unknown> | null,
    isLoading: false,
    loadUser: vi.fn(),
    sessionCheckBlocked: null as string | null,
    sessionCheckRetryAt: 0,
  },
}));
const passkeys = vi.hoisted(() => ({ getPasskeyAssertion: vi.fn() }));

vi.mock('../services/api', () => ({ stationSignInService: phone }));
vi.mock('../../../stores/authStore', () => ({
  useAuthStore: Object.assign((pick?: (s: typeof auth.state) => unknown) => (pick ? pick(auth.state) : auth.state), {
    getState: () => auth.state,
  }),
}));
vi.mock('../../../hooks/useTimezone', () => ({ useTimezone: () => 'America/New_York' }));
vi.mock('../components/StationCodeScanner', () => ({
  StationCodeScanner: ({ onCode }: { onCode: (code: string) => void }) => (
    <button onClick={() => onCode('scanned')}>Scan a station</button>
  ),
}));
vi.mock('../../../utils/passkeys', () => ({
  passkeysSupported: () => true,
  passkeyPromptError: () => 'The passkey prompt was closed.',
  getPasskeyAssertion: passkeys.getPasskeyAssertion,
}));

import StationSignInPage from './StationSignInPage';

const Login = () => <p>login {useLocation().search}</p>;
const show = (hash = '') => {
  window.history.replaceState(null, '', `/station-sign-in${hash}`);
  return render(
    <MemoryRouter initialEntries={['/station-sign-in']}>
      <Routes>
        <Route path="/station-sign-in" element={<StationSignInPage />} />
        <Route path="/login" element={<Login />} />
      </Routes>
    </MemoryRouter>
  );
};
const refusal = (status: number, detail: string) => ({ isAxiosError: true, response: { status, data: { detail } } });

beforeEach(() => {
  localStorage.clear();
  Object.values(phone).forEach((call) => call.mockReset());
  passkeys.getPasskeyAssertion.mockReset();
  auth.state.loadUser.mockReset();
  auth.state.sessionCheckBlocked = null;
  auth.state.user = { id: 'me', mfa_enabled: true, passkey_count: 0 };
  phone.claim.mockResolvedValue({ station_name: 'Bay desk' });
  phone.claimed.mockResolvedValue({ station_name: null });
  phone.approve.mockResolvedValue({ station_name: 'Bay desk' });
  phone.passkeyOptions.mockResolvedValue({ challenge: 'c' });
  phone.sessions.mockResolvedValue([]);
  phone.endSession.mockResolvedValue(undefined);
});

describe('StationSignInPage', () => {
  it('offers another try when the sign-in check gets no answer', async () => {
    localStorage.setItem('has_session', '1');
    auth.state.user = null;
    auth.state.sessionCheckBlocked = 'no-signal';
    show('#one-use');
    expect(await screen.findByRole('heading', { name: 'No signal' })).toBeInTheDocument();
    auth.state.loadUser.mockClear();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(auth.state.loadUser).toHaveBeenCalledTimes(1);
  });

  it('takes the scanned code once, removes it from the address, and asks for the authenticator code', async () => {
    show('#one-use');
    expect(await screen.findByRole('heading', { name: 'Sign in to Bay desk?' })).toBeInTheDocument();
    expect(phone.claim).toHaveBeenCalledTimes(1);
    expect(phone.claim).toHaveBeenCalledWith('one-use');
    expect(window.location.hash).toBe('');
    expect(screen.queryByLabelText('Password')).toBeNull();

    await userEvent.type(screen.getByLabelText('Authenticator code'), '123456');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in there' }));
    expect(phone.approve).toHaveBeenCalledWith({ code: '123456' });
    expect(await screen.findByRole('heading', { name: 'Bay desk is opening' })).toBeInTheDocument();
  });

  it('takes the next code scanned while it is still open', async () => {
    show();
    await screen.findByRole('button', { name: 'Scan a station' });
    window.history.replaceState(null, '', '/station-sign-in#next');
    act(() => void window.dispatchEvent(new HashChangeEvent('hashchange')));
    expect(await screen.findByRole('heading', { name: 'Sign in to Bay desk?' })).toBeInTheDocument();
    expect(phone.claim).toHaveBeenCalledWith('next');
  });

  it('sends a signed-out member to sign in and back here', async () => {
    auth.state.user = null;
    show('#one-use');
    expect(await screen.findByText('login ?from=%2Fstation-sign-in')).toBeInTheDocument();
  });

  it('asks for the password only from a member with neither second factor', async () => {
    auth.state.user = { id: 'me', mfa_enabled: false, passkey_count: 0 };
    show('#one-use');
    await userEvent.type(await screen.findByLabelText('Password'), ' spaced pass ');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in there' }));
    expect(phone.approve).toHaveBeenCalledWith({ password: ' spaced pass ' });
  });

  it('says which password to a member who signed in with Google', async () => {
    auth.state.user = { id: 'me', mfa_enabled: false, passkey_count: 0, sign_in_provider: 'google' };
    show('#one-use');
    expect(await screen.findByLabelText('Password')).toHaveAccessibleDescription(/This is your Logbook password/);
  });

  it('uses the passkey, and offers no password beside it', async () => {
    auth.state.user = { id: 'me', mfa_enabled: false, passkey_count: 1 };
    passkeys.getPasskeyAssertion.mockResolvedValue({ id: 'assertion' });
    show('#one-use');
    const button = await screen.findByRole('button', { name: 'Use your passkey' });
    await waitFor(() => expect(button).toBeEnabled());
    expect(screen.queryByLabelText('Password')).toBeNull();
    await userEvent.click(button);
    expect(phone.approve).toHaveBeenCalledWith({ passkey_credential: { id: 'assertion' } });
  });

  it('can start the passkey check again after losing its connection', async () => {
    auth.state.user = { id: 'me', mfa_enabled: false, passkey_count: 1 };
    phone.passkeyOptions.mockRejectedValueOnce(new Error('Network Error'));
    show('#one-use');
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Use your passkey' })).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('lists the station it opened however long the station took', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      show('#one-use');
      await user.type(await screen.findByLabelText('Authenticator code'), '123456');
      await user.click(screen.getByRole('button', { name: 'Sign in there' }));
      await screen.findByRole('heading', { name: 'Bay desk is opening' });
      phone.sessions.mockClear();
      phone.sessions.mockRejectedValueOnce(new Error('Network Error'));
      await act(() => vi.advanceTimersByTimeAsync(40_000));
      // Nobody has touched the phone, so none of these may keep it signed in.
      expect(phone.sessions).toHaveBeenCalledWith({ background: true });
      expect(phone.sessions).not.toHaveBeenCalledWith();
      expect(screen.queryByRole('alert')).toBeNull();
      phone.sessions.mockResolvedValue([{ id: 's1', station_name: 'Bay desk', since: '2026-12-29T18:00:00Z' }]);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(screen.getByRole('button', { name: 'Sign out there' })).toBeInTheDocument();

      // The station had a minute; after that there is nothing to wait for.
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      phone.sessions.mockClear();
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(phone.sessions).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps the question open after a wrong code, and starts over when the station moved on', async () => {
    phone.approve.mockRejectedValueOnce(refusal(400, 'That code is not right.'));
    show('#one-use');
    await userEvent.type(await screen.findByLabelText('Authenticator code'), '000000');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in there' }));
    expect(await screen.findByText('That code is not right.')).toBeInTheDocument();

    phone.approve.mockRejectedValueOnce(refusal(410, 'gone'));
    await userEvent.click(screen.getByRole('button', { name: 'Sign in there' }));
    expect(await screen.findByText(/has expired or was already used/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Scan a station' })).toBeInTheDocument();
  });

  it('lists the stations the member is signed in at, and signs out there', async () => {
    phone.sessions.mockResolvedValueOnce([{ id: 's1', station_name: 'Meeting hall', since: '2026-12-29T18:00:00Z' }]);
    show();
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out there' }));
    expect(phone.endSession).toHaveBeenCalledWith('s1');
    await waitFor(() => expect(screen.queryByText('Meeting hall')).toBeNull());
  });
});
