import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import userEvent from '@testing-library/user-event';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { Toaster } from 'react-hot-toast';

// Mock navigation so we can assert redirects
const mockNavigate = vi.fn();
vi.mock('react-router', async () => {
  const actual = await vi.importActual<typeof import('react-router')>('react-router');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
  };
});

// Auth store stub — unauthenticated, no lockout. `mockMfaRequired` switches the
// page to its second-factor step.
let mockMfaRequired = false;
let mockMfaToken: string | null = null;
let mockLoginLockouts: Record<string, { attempts: number; lockedUntil: number | null }> = {};
const mockCompleteMfaLogin = vi.fn();
const mockLogin = vi.fn();
// The user the store holds once a sign-in completes; the page reads it through
// getState to decide where to land (forms review F-10).
let mockIsAuthenticated = false;
let mockSignedInUser: Record<string, unknown> | null = null;
vi.mock('../stores/authStore', () => ({
  useAuthStore: Object.assign(
    () => ({
      login: (...a: unknown[]) => mockLogin(...a) as unknown,
      completeMfaLogin: (...a: unknown[]) => mockCompleteMfaLogin(...a) as unknown,
      cancelMfa: vi.fn(),
      mfaRequired: mockMfaRequired,
      mfaToken: mockMfaToken,
      isLoading: false,
      isAuthenticated: mockIsAuthenticated,
      error: null,
      clearError: vi.fn(),
      clearLogoutPurgeNotice: vi.fn(),
      loginLockouts: mockLoginLockouts,
    }),
    { getState: () => ({ user: mockSignedInUser, mfaRequired: mockMfaRequired }) }
  ),
  lockedUntilFor: (lockouts: Record<string, { lockedUntil: number | null }>, username: string) => {
    const until = lockouts[username.trim().toLowerCase()]?.lockedUntil ?? null;
    return until !== null && Date.now() < until ? until : null;
  },
}));

// authService stub (OAuth URL helpers, and the second-factor options)
const mockMfaChallenge = vi.fn();
vi.mock('../services/api', () => ({
  authService: {
    mfaChallenge: (...a: unknown[]) => mockMfaChallenge(...a) as unknown,
    getGoogleOAuthUrl: () => '/api/v1/auth/google',
    getMicrosoftOAuthUrl: () => '/api/v1/auth/microsoft',
    getAuthentikOAuthUrl: () => '/api/v1/auth/oauth/authentik',
  },
}));

const mockAssertion = vi.fn();
vi.mock('../utils/passkeys', () => ({
  passkeysSupported: () => true,
  getPasskeyAssertion: (options: unknown) => mockAssertion(options) as unknown,
  passkeyPromptError: () => 'The passkey request was cancelled or timed out. Try again.',
}));

const mockGet = vi.fn();
vi.mock('axios', () => ({
  default: { get: (...args: unknown[]) => mockGet(...args) as unknown },
}));

// Import AFTER mocks are registered
import { LoginPage } from './LoginPage';
import { providerReturnSearch, rememberReturnForProvider } from '../utils/postLoginRedirect';

const renderLogin = () =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <LoginPage />
    </MemoryRouter>
  );

describe('LoginPage onboarding guard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Branding / oauth-config calls are optional; default them to reject
    mockGet.mockRejectedValue(new Error('not mocked'));
  });

  it('redirects to /onboarding when the app has not been configured', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url === '/api/v1/onboarding/status') {
        return Promise.resolve({ data: { needs_onboarding: true } });
      }
      return Promise.reject(new Error('not mocked'));
    });

    renderLogin();

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/onboarding', { replace: true });
    });
    // The login form must not render for an unconfigured install
    expect(screen.queryByText(/Sign in to your account/i)).not.toBeInTheDocument();
  });

  it('renders the login form when onboarding is already complete', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url === '/api/v1/onboarding/status') {
        return Promise.resolve({ data: { needs_onboarding: false } });
      }
      // branding + oauth-config: return empty/disabled
      if (url === '/api/v1/auth/branding') {
        return Promise.resolve({ data: { name: null, logo: null } });
      }
      return Promise.resolve({ data: { googleEnabled: false, microsoftEnabled: false } });
    });

    renderLogin();

    await waitFor(() => {
      expect(screen.getByText(/Sign in to your account/i)).toBeInTheDocument();
    });
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboarding', { replace: true });
  });

  it('falls back to the login form when the status check fails', async () => {
    mockGet.mockImplementation((url: string) => {
      if (url === '/api/v1/onboarding/status') {
        return Promise.reject(new Error('network error'));
      }
      if (url === '/api/v1/auth/branding') {
        return Promise.resolve({ data: { name: null, logo: null } });
      }
      return Promise.resolve({ data: { googleEnabled: false, microsoftEnabled: false } });
    });

    renderLogin();

    await waitFor(() => {
      expect(screen.getByText(/Sign in to your account/i)).toBeInTheDocument();
    });
    expect(mockNavigate).not.toHaveBeenCalledWith('/onboarding', { replace: true });
  });
});

describe('LoginPage arrival notices', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/onboarding/status'
        ? Promise.resolve({ data: { needs_onboarding: false } })
        : Promise.resolve({ data: { name: null, logo: null, googleEnabled: false, microsoftEnabled: false } })
    );
  });

  it('says a password change signed the member out', async () => {
    // W04-1: after a change the member arrived here with no explanation.
    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { reason: 'password_changed' } }]}>
        <LoginPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/your password was changed/i)).toBeInTheDocument();
  });

  it('says what the sign-out that loaded the page left for it, once', async () => {
    // Signing out loads this page afresh, so the reason and the count of
    // cleared items arrive in session storage rather than router state.
    sessionStorage.setItem('signed_out_notice', JSON.stringify({ reason: 'timeout', unsyncedDiscarded: 2 }));
    render(
      <>
        <Toaster />
        <MemoryRouter initialEntries={['/login']}>
          <LoginPage />
        </MemoryRouter>
      </>
    );

    expect(await screen.findByText(/session (has )?expired|signed out|inactivity/i)).toBeInTheDocument();
    expect(await screen.findByText(/2 unsent items were cleared/)).toBeInTheDocument();
    expect(sessionStorage.getItem('signed_out_notice')).toBeNull();
  });

  it('says nothing about a password change on an ordinary visit', async () => {
    renderLogin();

    expect(await screen.findByText(/Sign in to your account/i)).toBeInTheDocument();
    expect(screen.queryByText(/your password was changed/i)).not.toBeInTheDocument();
  });
});

describe('LoginPage second-factor step', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockReset();
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/onboarding/status'
        ? Promise.resolve({ data: { needs_onboarding: false } })
        : Promise.reject(new Error('not mocked'))
    );
    mockCompleteMfaLogin.mockReset();
    mockCompleteMfaLogin.mockResolvedValue(undefined);
    mockMfaRequired = true;
  });

  afterEach(() => {
    mockMfaRequired = false;
  });

  // Authenticator apps show the code in two groups ("123 456"), and the
  // server takes exactly six characters, so a correct code typed as shown
  // was refused with "code: Value is too long" (workflow review W02-10).
  it('sends an authenticator code typed with a space as six digits', async () => {
    renderLogin();
    fireEvent.change(await screen.findByLabelText('Authenticator code'), { target: { value: ' 123 456 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Verify' }));

    await waitFor(() => expect(mockCompleteMfaLogin).toHaveBeenCalledWith('123456'));
  });

  // Recovery codes are four groups of five (mfa_service.generate_recovery_codes).
  // The placeholder showed two, and a member copying that shape entered half a
  // code (workflow review W04).
  it('shows the full recovery-code shape as the placeholder', async () => {
    renderLogin();
    fireEvent.click(await screen.findByRole('button', { name: 'Use a recovery code' }));
    expect(screen.getByLabelText('Recovery code')).toHaveAttribute('placeholder', 'xxxxx-xxxxx-xxxxx-xxxxx');
  });
});

describe('LoginPage passkey second factor', () => {
  const options = { challenge: 'c-1', allowCredentials: [{ id: 'cred-1', type: 'public-key' }] };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockReset();
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/onboarding/status'
        ? Promise.resolve({ data: { needs_onboarding: false } })
        : Promise.reject(new Error('not mocked'))
    );
    mockMfaChallenge.mockReset();
    mockAssertion.mockReset();
    mockAssertion.mockResolvedValue({ id: 'cred-1', response: {} });
    mockCompleteMfaLogin.mockReset();
    mockSignedInUser = null;
    mockCompleteMfaLogin.mockResolvedValue(undefined);
    mockMfaRequired = true;
    mockMfaToken = 'pending-token';
  });

  afterEach(() => {
    mockMfaRequired = false;
    mockMfaToken = null;
  });

  it('offers only the passkey to a member without an authenticator app', async () => {
    mockMfaChallenge.mockResolvedValue({ totp: false, passkey_options: options });
    renderLogin();

    expect(await screen.findByRole('button', { name: 'Use your passkey' })).toBeInTheDocument();
    expect(mockMfaChallenge).toHaveBeenCalledWith('pending-token');
    expect(screen.queryByLabelText('Authenticator code')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Use a recovery code' })).toBeInTheDocument();
  });

  it('signs in with the passkey answer', async () => {
    mockMfaChallenge.mockResolvedValue({ totp: false, passkey_options: options });
    renderLogin();

    fireEvent.click(await screen.findByRole('button', { name: 'Use your passkey' }));

    await waitFor(() =>
      expect(mockCompleteMfaLogin).toHaveBeenCalledWith(undefined, undefined, { id: 'cred-1', response: {} })
    );
    expect(mockAssertion).toHaveBeenCalledWith(options);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true }));
  });

  it('lands a member who must change their password on /account, not the dashboard (forms review F-10)', async () => {
    mockMfaChallenge.mockResolvedValue({ totp: false, passkey_options: options });
    mockSignedInUser = { id: 'u-1', must_change_password: true, password_expired: false };
    renderLogin();

    fireEvent.click(await screen.findByRole('button', { name: 'Use your passkey' }));

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/account', { replace: true, state: { forcePasswordChange: true } })
    );
    expect(mockNavigate).not.toHaveBeenCalledWith('/dashboard', expect.anything());
  });

  it('offers the passkey and the code to a member with both', async () => {
    mockMfaChallenge.mockResolvedValue({ totp: true, passkey_options: options });
    renderLogin();

    expect(await screen.findByRole('button', { name: 'Use your passkey' })).toBeInTheDocument();
    expect(screen.getByLabelText('Authenticator code')).toBeInTheDocument();
  });

  it('keeps the code form when the member has no passkey', async () => {
    mockMfaChallenge.mockResolvedValue({ totp: true, passkey_options: null });
    renderLogin();

    expect(await screen.findByLabelText('Authenticator code')).toBeInTheDocument();
    await waitFor(() => expect(mockMfaChallenge).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Use your passkey' })).not.toBeInTheDocument();
  });

  it('explains a cancelled prompt and fetches a fresh challenge', async () => {
    mockMfaChallenge.mockResolvedValue({ totp: false, passkey_options: options });
    mockAssertion.mockRejectedValueOnce(Object.assign(new Error('cancelled'), { name: 'NotAllowedError' }));
    renderLogin();

    fireEvent.click(await screen.findByRole('button', { name: 'Use your passkey' }));

    expect(await screen.findByText(/cancelled or timed out/)).toBeInTheDocument();
    expect(mockCompleteMfaLogin).not.toHaveBeenCalled();
    await waitFor(() => expect(mockMfaChallenge).toHaveBeenCalledTimes(2));
  });
});

// LOC-37: an expired session reaches this page by full page load from the API
// client, which can carry the page it left only in `?from=`. Signing in must
// land there — for a member at a room's door, the room's check-in page.
describe('LoginPage return after an expired session', () => {
  const options = { challenge: 'c-1', allowCredentials: [{ id: 'cred-1', type: 'public-key' }] };

  const signInAt = async (url: string) => {
    render(
      <MemoryRouter initialEntries={[url]}>
        <LoginPage />
      </MemoryRouter>
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Use your passkey' }));
    await waitFor(() => expect(mockCompleteMfaLogin).toHaveBeenCalled());
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockReset();
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/onboarding/status'
        ? Promise.resolve({ data: { needs_onboarding: false } })
        : Promise.reject(new Error('not mocked'))
    );
    mockMfaChallenge.mockReset();
    mockMfaChallenge.mockResolvedValue({ totp: false, passkey_options: options });
    mockAssertion.mockReset();
    mockAssertion.mockResolvedValue({ id: 'cred-1', response: {} });
    mockCompleteMfaLogin.mockReset();
    mockSignedInUser = null;
    mockCompleteMfaLogin.mockResolvedValue(undefined);
    mockMfaRequired = true;
    mockMfaToken = 'pending-token';
  });

  afterEach(() => {
    mockMfaRequired = false;
    mockMfaToken = null;
  });

  it('returns the member to the room they tapped', async () => {
    await signInAt('/login?from=%2Flocations%2Froom-7%2Fcheck-in%3Ftag%3Ddoor');

    await waitFor(() =>
      expect(mockNavigate).toHaveBeenCalledWith('/locations/room-7/check-in?tag=door', { replace: true })
    );
  });

  it('returns an already signed-in member there too', async () => {
    mockIsAuthenticated = true;
    try {
      render(
        <MemoryRouter initialEntries={['/login?from=%2Fstation-sign-in']}>
          <LoginPage />
        </MemoryRouter>
      );
      await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/station-sign-in', { replace: true }));
      expect(mockNavigate).not.toHaveBeenCalledWith('/dashboard', expect.anything());
    } finally {
      mockIsAuthenticated = false;
    }
  });

  it('will not follow a from that leaves the app', async () => {
    await signInAt('/login?from=%2F%2Fevil.example%2Fphish');

    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true }));
    expect(mockNavigate).not.toHaveBeenCalledWith('//evil.example/phish', expect.anything());
  });
});

describe('LoginPage single sign-on (W01-11)', () => {
  const answer = (oauth: Record<string, boolean>) => (url: string) =>
    url === '/api/v1/onboarding/status'
      ? Promise.resolve({ data: { needs_onboarding: false } })
      : url === '/api/v1/auth/branding'
        ? Promise.resolve({ data: { name: null, logo: null } })
        : Promise.resolve({ data: oauth });

  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockReset();
  });

  it('offers Authentik when the server has it set up', async () => {
    mockGet.mockImplementation(answer({ googleEnabled: false, microsoftEnabled: false, authentikEnabled: true }));
    renderLogin();

    expect(await screen.findByRole('button', { name: /authentik sso/i })).toBeInTheDocument();
  });

  it('offers no Authentik button otherwise, including from an older server', async () => {
    mockGet.mockImplementation(answer({ googleEnabled: false, microsoftEnabled: false }));
    renderLogin();

    expect(await screen.findByText(/Sign in to your account/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /authentik sso/i })).not.toBeInTheDocument();
  });

  it('puts the provider first and the password behind a link', async () => {
    mockGet.mockImplementation(answer({ googleEnabled: true, microsoftEnabled: false }));
    renderLogin();

    const google = await screen.findByRole('button', { name: 'Sign in with Google' });
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /forgot your password/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Sign in with a password' }));

    const username = screen.getByLabelText('Username or Email');
    expect(username).toHaveFocus();
    expect(google.compareDocumentPosition(username)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /forgot your password/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('does not draw the password boxes before it knows the provider', async () => {
    let settle: (value: unknown) => void = () => undefined;
    const base = answer({});
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/auth/oauth-config' ? new Promise((resolve) => (settle = resolve)) : base(url)
    );
    renderLogin();

    await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/api/v1/auth/oauth-config', { timeout: 3000 }));
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    settle({ data: { googleEnabled: true, microsoftEnabled: false } });

    expect(await screen.findByRole('button', { name: 'Sign in with Google' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('shows the password boxes when the provider check fails', async () => {
    const base = answer({});
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/auth/oauth-config' ? Promise.reject(new Error('timeout')) : base(url)
    );
    renderLogin();

    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
  });

  it('opens the password boxes for a member told to use their new password', async () => {
    mockGet.mockImplementation(answer({ googleEnabled: true, microsoftEnabled: false }));
    render(
      <MemoryRouter initialEntries={[{ pathname: '/login', state: { reason: 'password_changed' } }]}>
        <LoginPage />
      </MemoryRouter>
    );

    expect(await screen.findByRole('button', { name: 'Sign in with Google' })).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toBeInTheDocument();
  });

  it.each([
    ['suspended', /your membership is suspended/i],
    ['membership_ended', /your membership has ended/i],
    ['inactive', /this account is closed/i],
  ])('says why a sign-in was refused: %s', async (code, message) => {
    mockGet.mockImplementation(answer({ googleEnabled: true, microsoftEnabled: false, authentikEnabled: false }));
    render(
      <MemoryRouter initialEntries={[`/login?error=${code}`]}>
        <LoginPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it('remembers where the member was going while the provider has the page', async () => {
    mockGet.mockImplementation(answer({ googleEnabled: true, microsoftEnabled: false }));
    render(
      <MemoryRouter initialEntries={['/login?from=%2Fstation-sign-in']}>
        <LoginPage />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Sign in with Google' }));

    expect(providerReturnSearch()).toBe('?from=%2Fstation-sign-in');
  });

  it('still knows where the member was going after the provider refuses', async () => {
    sessionStorage.clear();
    rememberReturnForProvider(null, '?from=%2Fstation-sign-in');
    mockGet.mockImplementation(answer({ googleEnabled: true, microsoftEnabled: false }));
    render(
      <MemoryRouter initialEntries={['/login?error=access_denied']}>
        <LoginPage />
      </MemoryRouter>
    );

    expect(await screen.findByText('Sign-in was cancelled.')).toBeInTheDocument();
    expect(mockNavigate).toHaveBeenCalledWith(
      { pathname: '/login', search: '?from=%2Fstation-sign-in' },
      { replace: true }
    );
    sessionStorage.clear();
  });

  it('explains a provider the department has switched off', async () => {
    mockGet.mockImplementation(answer({ googleEnabled: false, microsoftEnabled: false }));
    render(
      <MemoryRouter initialEntries={['/login?error=provider_off']}>
        <LoginPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/does not use that way of signing in/i)).toBeInTheDocument();
  });

  it('explains a provider that could not be reached', async () => {
    mockGet.mockImplementation(answer({ googleEnabled: false, microsoftEnabled: false, authentikEnabled: true }));
    render(
      <MemoryRouter initialEntries={['/login?error=provider_unavailable']}>
        <LoginPage />
      </MemoryRouter>
    );

    expect(await screen.findByText(/sign-in service could not be reached/i)).toBeInTheDocument();
  });
});

// W02-8 (owner decision 2026-11-05): the wait belongs to the account typed. At a
// shared station, one member's failures held the next member's Sign in button.
describe('LoginPage wait after failed sign-ins', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGet.mockReset();
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/onboarding/status'
        ? Promise.resolve({ data: { needs_onboarding: false } })
        : Promise.reject(new Error('not mocked'))
    );
    mockLoginLockouts = { review_member2: { attempts: 6, lockedUntil: Date.now() + 60_000 } };
  });

  afterEach(() => {
    mockLoginLockouts = {};
  });

  it('holds only the account that failed', async () => {
    renderLogin();
    const username = await screen.findByLabelText('Username or Email');

    fireEvent.change(username, { target: { value: 'Review_Member2' } });
    expect(screen.getByRole('button', { name: /^Wait \d+s$/ })).toBeDisabled();

    fireEvent.change(username, { target: { value: 'review_member' } });
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();
  });
});

describe('LoginPage failed sign-in', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLogin.mockReset();
    mockLogin.mockRejectedValue(new Error('Invalid credentials'));
    mockGet.mockReset();
    mockGet.mockImplementation((url: string) =>
      url === '/api/v1/onboarding/status'
        ? Promise.resolve({ data: { needs_onboarding: false } })
        : Promise.reject(new Error('not mocked'))
    );
  });

  it('puts focus back on the password, selected, so it can be retyped (forms review F-11)', async () => {
    const user = userEvent.setup();
    renderLogin();
    await user.type(await screen.findByLabelText('Username or Email'), 'review_member');
    const password = screen.getByLabelText('Password');
    await user.type(password, 'wrong-password{Enter}');

    await waitFor(() => expect(password).toHaveFocus());
    const field = password as HTMLInputElement;
    expect(field.selectionStart).toBe(0);
    expect(field.selectionEnd).toBe('wrong-password'.length);
  });
});
