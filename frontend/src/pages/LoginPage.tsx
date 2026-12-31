import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate, useLocation, Link } from 'react-router';
import { lockedUntilFor, useAuthStore } from '../stores/authStore';
import { providerReturnSearch, rememberReturnForProvider, signInLanding } from '../utils/postLoginRedirect';
import { authService } from '../services/api';
import axios from 'axios';
import toast from 'react-hot-toast';
import { Fingerprint, KeyRound } from 'lucide-react';
import type { MfaChallenge } from '../types/auth';
import { getErrorMessage } from '../utils/errorHandling';
import { clearSignedOutNotice, readSignedOutNotice, unsyncedDiscardedMessage } from '../utils/signedOutNotice';
import { getPasskeyAssertion, passkeyPromptError, passkeysSupported } from '../utils/passkeys';

// OAuth configuration - these would be loaded from organization settings
interface OAuthConfig {
  googleEnabled: boolean;
  microsoftEnabled: boolean;
  // Absent from servers older than the Authentik provider.
  authentikEnabled?: boolean | undefined;
}

interface OrgBranding {
  name: string | null;
  logo: string | null;
}

interface OnboardingStatus {
  needs_onboarding: boolean;
}

// How long the page waits to learn the department's provider before it falls
// back to the password form, so a slow answer never blocks signing in.
const OAUTH_CONFIG_TIMEOUT_MS = 3_000;

export const LoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    login,
    completeMfaLogin,
    cancelMfa,
    mfaRequired,
    mfaToken,
    isLoading,
    isAuthenticated,
    error,
    clearError,
    loginLockouts,
    lastLogoutPurge,
    clearLogoutPurgeNotice,
  } = useAuthStore();

  // After a refused sign-in, focus goes back to the password with its text
  // selected, so the member can retype it at once (forms review F-11). The
  // field is disabled while the request runs, so this waits for isLoading.
  const passwordRef = useRef<HTMLInputElement>(null);
  const [refocusPassword, setRefocusPassword] = useState(false);
  useEffect(() => {
    if (!refocusPassword || isLoading) return;
    passwordRef.current?.focus();
    passwordRef.current?.select();
    setRefocusPassword(false);
  }, [refocusPassword, isLoading]);

  const [formData, setFormData] = useState({
    username: '',
    password: '',
  });
  const [mfaCode, setMfaCode] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  // What the pending sign-in can be finished with. Null until loaded, and left
  // null if loading fails, in which case the code form is shown as before.
  const [mfaChallenge, setMfaChallenge] = useState<MfaChallenge | null>(null);
  const [passkeyError, setPasskeyError] = useState<string | null>(null);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, string>>({});
  const [lockoutRemaining, setLockoutRemaining] = useState(0);
  // The wait belongs to the account typed, so the next member at a shared
  // station is not held by the last one's failures (W02-8).
  const lockedUntil = lockedUntilFor(loginLockouts, formData.username);
  const [oauthError, setOAuthError] = useState<string | null>(null);
  const [branding, setBranding] = useState<OrgBranding>({ name: null, logo: null });
  const [oauthConfig, setOAuthConfig] = useState<OAuthConfig>({
    googleEnabled: false,
    microsoftEnabled: false,
  });
  // Which form to show depends on the provider, so the page waits for it rather
  // than drawing the password boxes and then taking them away.
  const [checkingOAuth, setCheckingOAuth] = useState(true);
  const [passwordOpened, setPasswordOpened] = useState(false);
  const usernameRef = useRef<HTMLInputElement>(null);
  // The link that opened the form is gone, so focus moves to its first field.
  useEffect(() => {
    if (passwordOpened) usernameRef.current?.focus();
  }, [passwordOpened]);
  // Block the login form until we've confirmed the app has actually been
  // configured. An unconfigured install has no accounts to sign into, so the
  // user belongs in the onboarding wizard, not here.
  const [checkingOnboarding, setCheckingOnboarding] = useState(true);

  // What the sign-out that loaded this page left to say.
  const [signedOutNotice] = useState(readSignedOutNotice);
  const signedOutReason = signedOutNotice.reason ?? (location.state as { reason?: string } | null)?.reason;
  const discardedAtSignOut = lastLogoutPurge?.unsyncedDiscarded ?? signedOutNotice.unsyncedDiscarded ?? 0;
  const discardedShownRef = useRef(false);
  useEffect(() => {
    clearSignedOutNotice();
  }, []);

  // Logout purges device-local drafts and offline queues on shared station
  // computers (see purgeLocalMemberData). Tell the member once if that
  // discarded unsent work — losing it silently would be worse than the
  // privacy risk we're mitigating.
  useEffect(() => {
    if (discardedAtSignOut > 0 && !discardedShownRef.current) {
      discardedShownRef.current = true;
      toast(unsyncedDiscardedMessage(discardedAtSignOut), { duration: 8000, icon: '🔒' });
      clearLogoutPurgeNotice();
    }
  }, [discardedAtSignOut, clearLogoutPurgeNotice]);

  // If user is already authenticated, redirect to where they were going — or straight to
  // /account when their password must change or MFA must be set up first.
  useEffect(() => {
    if (isAuthenticated) {
      const landing = signInLanding(useAuthStore.getState().user, location.state, location.search);
      void navigate(landing.to, landing.state ? { replace: true, state: landing.state } : { replace: true });
    }
  }, [isAuthenticated, navigate, location.state, location.search]);

  // Guard /login against unconfigured installations: if onboarding hasn't been
  // completed there is nothing to log into, so send the user to onboarding
  // instead of rendering the login form.
  useEffect(() => {
    let cancelled = false;
    const checkOnboarding = async () => {
      try {
        const response = await axios.get<OnboardingStatus>('/api/v1/onboarding/status');
        if (!cancelled && response.data?.needs_onboarding) {
          void navigate('/onboarding', { replace: true });
          return;
        }
      } catch {
        // If the status check fails we can't confirm the app is unconfigured.
        // Fall through and render the login page; an unconfigured backend
        // can't authenticate anyone anyway.
      }
      if (!cancelled) {
        setCheckingOnboarding(false);
      }
    };
    void checkOnboarding();
    return () => {
      cancelled = true;
    };
  }, [navigate]);

  // Countdown timer for client-side lockout
  useEffect(() => {
    if (!lockedUntil || Date.now() >= lockedUntil) {
      setLockoutRemaining(0);
      return;
    }
    const tick = () => {
      const remaining = Math.max(0, Math.ceil((lockedUntil - Date.now()) / 1_000));
      setLockoutRemaining(remaining);
    };
    tick();
    const id = setInterval(tick, 1_000);
    return () => clearInterval(id);
  }, [lockedUntil]);

  // Load branding and OAuth configuration on mount
  useEffect(() => {
    // Clear any previous errors when component mounts
    clearError();

    // Load organization branding (logo + name) for the login page
    const loadBranding = async () => {
      try {
        const response = await axios.get<OrgBranding>('/api/v1/auth/branding');
        // SEC: Validate logo URL protocol to prevent javascript: or data:text/html XSS
        const logo = response.data.logo;
        // SEC: Allow only safe raster image data URIs — SVG can contain embedded JS
        const safeLogo =
          typeof logo === 'string' &&
          (logo.startsWith('http://') ||
            logo.startsWith('https://') ||
            logo.startsWith('/') ||
            logo.startsWith('data:image/png') ||
            logo.startsWith('data:image/jpeg') ||
            logo.startsWith('data:image/webp') ||
            logo.startsWith('data:image/gif'))
            ? logo
            : null;
        setBranding({ ...response.data, logo: safeLogo });
      } catch (_err) {
        // Branding is optional - login page works fine without it
      }
    };

    const loadOAuthConfig = async () => {
      try {
        const response = await axios.get<OAuthConfig>('/api/v1/auth/oauth-config', {
          timeout: OAUTH_CONFIG_TIMEOUT_MS,
        });
        setOAuthConfig(response.data);
      } catch {
        // OAuth config is optional - leave defaults (disabled)
      } finally {
        setCheckingOAuth(false);
      }
    };

    void loadBranding();
    void loadOAuthConfig();
  }, [clearError]);

  // Surface OAuth failures: the backend redirects to /login?error=<code> when
  // a Google sign-in cannot be completed.
  useEffect(() => {
    const code = new URLSearchParams(location.search).get('error');
    if (!code) return;
    // The same codes come back from every provider's callback, so the wording
    // must not name one provider.
    const messages: Record<string, string> = {
      access_denied: 'Sign-in was cancelled.',
      invalid_state: 'Your sign-in expired. Try again.',
      domain_not_allowed: "That account's email domain isn't allowed. Contact your administrator.",
      no_account: 'No member has that email address. Ask your administrator to check the email on your member record.',
      no_email: 'That sign-in account has no email address. Contact your administrator.',
      suspended: 'Your membership is suspended, so you cannot sign in. Contact your department with any questions.',
      membership_ended: 'Your membership has ended, so you cannot sign in. Contact your department with any questions.',
      inactive: 'This account is closed. Contact your department.',
      account_conflict:
        'Your member record is linked to a different sign-in account. Sign in with your password, or contact your administrator.',
      unverified_email: 'Your sign-in provider has not verified your email address.',
      provider_off:
        'Your department does not use that way of signing in. Use the options below, or contact your administrator.',
      provider_unavailable: 'The sign-in service could not be reached. Try again, or contact your administrator.',
      provider_misconfigured: 'Single sign-on is not set up correctly. Contact your administrator.',
    };
    setOAuthError(messages[code] || 'Sign-in failed. Try again.');
    // Strip the error param so a refresh doesn't re-show it.
    void navigate({ pathname: '/login', search: providerReturnSearch() }, { replace: true });
  }, [location.search, navigate]);

  const validateForm = (): boolean => {
    const errors: Record<string, string> = {};

    if (!formData.username.trim()) {
      errors.username = 'Username or email is required';
    }

    if (!formData.password) {
      errors.password = 'Password is required';
    }

    setFormErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const redirectAfterAuth = () => {
    const landing = signInLanding(useAuthStore.getState().user, location.state, location.search);
    void navigate(landing.to, landing.state ? { replace: true, state: landing.state } : { replace: true });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!validateForm()) {
      return;
    }

    try {
      await login({
        username: formData.username,
        password: formData.password,
      });
      // If the account has MFA, login set mfaRequired instead of a session —
      // stay on the page to collect the second factor.
      if (useAuthStore.getState().mfaRequired) {
        return;
      }
      // Back to the page ProtectedRoute stopped them at, or the one an expired
      // session sent them from by full page load (`?from=`) — see
      // postLoginRedirect for the open-redirect guard. A forced password change
      // or MFA setup lands on /account directly (forms review F-10).
      redirectAfterAuth();
    } catch (_err) {
      // Error is handled by the store and displayed via error state
      setRefocusPassword(true);
    }
  };

  // Each passkey challenge is single-use, so a fresh one is fetched up front
  // and again after every attempt. Fetching it before the tap, not inside the
  // click handler, keeps the prompt within Safari's user-gesture window.
  const loadMfaChallenge = useCallback(async () => {
    if (!mfaToken) return;
    try {
      setMfaChallenge(await authService.mfaChallenge(mfaToken));
    } catch (err) {
      setMfaChallenge(null);
      setPasskeyError(getErrorMessage(err, 'Could not load your sign-in options. Enter a code instead.'));
    }
  }, [mfaToken]);

  useEffect(() => {
    if (!mfaRequired) {
      setMfaChallenge(null);
      setPasskeyError(null);
      return;
    }
    void loadMfaChallenge();
  }, [mfaRequired, loadMfaChallenge]);

  const passkeyOptions = passkeysSupported() ? (mfaChallenge?.passkey_options ?? null) : null;
  // Without a loaded challenge the member may still have an authenticator, so
  // the code form stays available rather than leaving them with nothing.
  const showCodeForm = useRecoveryCode || !mfaChallenge || mfaChallenge.totp || !passkeyOptions;

  const handlePasskey = async () => {
    if (!passkeyOptions || passkeyBusy) return;
    setPasskeyError(null);
    clearError();
    setPasskeyBusy(true);
    try {
      let credential;
      try {
        credential = await getPasskeyAssertion(passkeyOptions);
      } catch (err) {
        setPasskeyError(passkeyPromptError(err));
        void loadMfaChallenge();
        return;
      }
      try {
        await completeMfaLogin(undefined, undefined, credential);
        redirectAfterAuth();
      } catch (_err) {
        // Error surfaced via store error state; the challenge was spent.
        void loadMfaChallenge();
      }
    } finally {
      setPasskeyBusy(false);
    }
  };

  const handleMfaSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = mfaCode.trim();
    if (!value) return;
    try {
      if (useRecoveryCode) {
        await completeMfaLogin(undefined, value);
      } else {
        // Authenticator apps show the code as "123 456"; the server takes
        // exactly six digits, so the grouping space is dropped (W02-10).
        await completeMfaLogin(value.replace(/\s+/g, ''));
      }
      redirectAfterAuth();
    } catch (_err) {
      // Error surfaced via store error state.
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    // Clear error for this field when user starts typing
    if (formErrors[name]) {
      setFormErrors((prev) => ({ ...prev, [name]: '' }));
    }
  };

  const handleGoogleLogin = () => {
    // Redirect to Google OAuth endpoint
    rememberReturnForProvider(location.state, location.search);
    window.location.href = authService.getGoogleOAuthUrl();
  };

  const handleMicrosoftLogin = () => {
    // Redirect to Microsoft OAuth endpoint
    rememberReturnForProvider(location.state, location.search);
    window.location.href = authService.getMicrosoftOAuthUrl();
  };

  const handleAuthentikLogin = () => {
    rememberReturnForProvider(location.state, location.search);
    window.location.href = authService.getAuthentikOAuthUrl();
  };

  const hasOAuthEnabled = oauthConfig.googleEnabled || oauthConfig.microsoftEnabled || oauthConfig.authentikEnabled;

  // "Sign in with your new password" has to have somewhere to type it.
  const showPasswordForm = !hasOAuthEnabled || passwordOpened || signedOutReason === 'password_changed';

  // While we confirm the app is configured, show a spinner rather than
  // flashing the login form (which we may immediately redirect away from).
  if (checkingOnboarding || checkingOAuth) {
    return (
      <main
        className="from-theme-bg-from via-theme-bg-via to-theme-bg-to relative flex min-h-screen items-center justify-center bg-linear-to-br px-4 py-12 sm:px-6 lg:px-8"
        id="main-content"
        tabIndex={-1}
      >
        <div role="status" aria-live="polite">
          <div
            className="border-theme-accent-red inline-block h-12 w-12 animate-spin rounded-full border-t-4 border-b-4"
            aria-hidden="true"
          />
          <span className="sr-only">Loading sign-in</span>
        </div>
      </main>
    );
  }

  if (mfaRequired) {
    return (
      <main
        className="from-theme-bg-from via-theme-bg-via to-theme-bg-to relative flex min-h-screen items-center justify-center bg-linear-to-br px-4 py-12 pb-24 sm:px-6 lg:px-8"
        id="main-content"
        tabIndex={-1}
      >
        <div className="w-full max-w-md space-y-8">
          <div>
            <div className="flex justify-center">
              <div className="flex h-36 max-w-[18rem] items-center justify-center overflow-hidden rounded-lg shadow-md">
                <img
                  src={branding.logo || '/logo-256.png'}
                  alt={branding.name ? `${branding.name} logo` : 'The Logbook logo'}
                  className="max-h-full max-w-full object-contain"
                />
              </div>
            </div>
            <h1 className="text-theme-text-primary mt-4 text-center text-3xl font-extrabold">
              Two-factor authentication
            </h1>
            <p className="text-theme-text-secondary mt-2 text-center text-sm">
              {useRecoveryCode
                ? 'Enter one of your saved recovery codes.'
                : passkeyOptions && !showCodeForm
                  ? 'Confirm with the passkey on your phone or computer.'
                  : passkeyOptions
                    ? 'Use your passkey, or enter the 6-digit code from your authenticator app.'
                    : 'Enter the 6-digit code from your authenticator app.'}
            </p>
          </div>

          {passkeyError && (
            <div
              className="rounded-md border border-red-200 bg-red-50 p-4 dark:border-red-500/30 dark:bg-red-500/10"
              role="alert"
              aria-live="assertive"
            >
              <p className="text-sm text-red-700 dark:text-red-300">{passkeyError}</p>
            </div>
          )}

          {passkeyOptions && !useRecoveryCode && (
            <div className="space-y-3">
              <button
                type="button"
                onClick={() => void handlePasskey()}
                disabled={passkeyBusy || isLoading}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-violet-700 px-4 py-2.5 font-medium text-white hover:bg-violet-800 disabled:opacity-50"
              >
                <Fingerprint className="h-5 w-5" aria-hidden="true" />
                {passkeyBusy ? 'Waiting for your passkey…' : 'Use your passkey'}
              </button>
              {showCodeForm && <p className="text-theme-text-muted text-center text-xs tracking-wide uppercase">or</p>}
            </div>
          )}

          <form
            className="mt-8 space-y-6"
            onSubmit={(e) => {
              void handleMfaSubmit(e);
            }}
            aria-label="Two-factor authentication form"
          >
            {error && (
              <div
                className="rounded-md border border-red-200 bg-red-50 p-4 dark:border-red-500/30 dark:bg-red-500/10"
                role="alert"
                aria-live="assertive"
              >
                <p className="text-sm text-red-700 dark:text-red-300">{error}</p>
              </div>
            )}
            {showCodeForm && (
              <>
                <div>
                  <label htmlFor="mfa-code" className="text-theme-text-secondary mb-1 block text-sm font-medium">
                    {useRecoveryCode ? 'Recovery code' : 'Authenticator code'}
                  </label>
                  <input
                    id="mfa-code"
                    name="mfa-code"
                    type="text"
                    autoFocus={!passkeyOptions || useRecoveryCode}
                    autoComplete="one-time-code"
                    inputMode={useRecoveryCode ? 'text' : 'numeric'}
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value)}
                    placeholder={useRecoveryCode ? 'xxxxx-xxxxx-xxxxx-xxxxx' : '123456'}
                    className="form-input"
                  />
                </div>
                <button
                  type="submit"
                  disabled={isLoading || !mfaCode.trim()}
                  className="flex w-full justify-center rounded-lg bg-violet-700 px-4 py-2.5 font-medium text-white hover:bg-violet-800 disabled:opacity-50"
                >
                  {isLoading ? 'Verifying…' : 'Verify'}
                </button>
              </>
            )}
            <div className="flex items-center justify-between text-sm">
              <button
                type="button"
                onClick={() => {
                  setUseRecoveryCode((v) => !v);
                  setMfaCode('');
                  clearError();
                }}
                className="text-violet-600 hover:underline dark:text-violet-400"
              >
                {useRecoveryCode
                  ? passkeyOptions && !mfaChallenge?.totp
                    ? 'Use your passkey'
                    : 'Use authenticator code'
                  : 'Use a recovery code'}
              </button>
              <button
                type="button"
                onClick={() => {
                  cancelMfa();
                  setMfaCode('');
                  setUseRecoveryCode(false);
                  setPasskeyError(null);
                }}
                className="text-theme-text-muted hover:text-theme-text-primary"
              >
                Back to sign in
              </button>
            </div>
          </form>
        </div>
      </main>
    );
  }

  return (
    <main
      className="from-theme-bg-from via-theme-bg-via to-theme-bg-to relative flex min-h-screen items-center justify-center bg-linear-to-br px-4 py-12 pb-24 sm:px-6 lg:px-8"
      id="main-content"
      tabIndex={-1}
    >
      <div className="w-full max-w-md space-y-8">
        <div>
          <div className="flex justify-center">
            <div className="flex h-36 max-w-[18rem] items-center justify-center overflow-hidden rounded-lg shadow-md">
              <img
                src={branding.logo || '/logo-256.png'}
                alt={branding.name ? `${branding.name} logo` : 'The Logbook logo'}
                className="max-h-full max-w-full object-contain"
              />
            </div>
          </div>
          <h1 className="text-theme-text-primary mt-4 text-center text-3xl font-extrabold">
            {branding.name ? `Sign in to ${branding.name}` : 'Sign in to your account'}
          </h1>
          <p className="text-theme-text-secondary mt-2 text-center text-sm">Access The Logbook platform</p>
        </div>

        <form
          className="mt-8 space-y-6"
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          aria-label="Sign in form"
        >
          {signedOutReason === 'password_changed' && (
            <div
              className="rounded-md border border-green-200 bg-green-50 p-4 dark:border-green-500/30 dark:bg-green-500/10"
              role="status"
              aria-live="polite"
            >
              <p className="text-sm font-medium text-green-800 dark:text-green-300">
                Your password was changed, and you have been signed out everywhere. Sign in with your new password.
              </p>
            </div>
          )}

          {signedOutReason === 'timeout' && (
            <div
              className="rounded-md border border-yellow-200 bg-yellow-50 p-4 dark:border-yellow-500/30 dark:bg-yellow-500/10"
              role="alert"
              aria-live="polite"
            >
              <div className="flex">
                <div className="shrink-0">
                  <svg
                    className="h-5 w-5 text-yellow-700 dark:text-yellow-400"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.168 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495zM10 5a.75.75 0 01.75.75v3.5a.75.75 0 01-1.5 0v-3.5A.75.75 0 0110 5zm0 9a1 1 0 100-2 1 1 0 000 2z"
                      clipRule="evenodd"
                    />
                  </svg>
                </div>
                <div className="ml-3">
                  <p className="text-sm font-medium text-yellow-800 dark:text-yellow-400">
                    You were signed out after a period of inactivity. Sign in again.
                  </p>
                </div>
              </div>
            </div>
          )}

          {(error?.trim() || oauthError) && (
            <div className="rounded-md bg-red-50 p-4 dark:bg-red-500/10" role="alert" aria-live="assertive">
              <div className="flex">
                <div className="shrink-0">
                  <svg
                    className="h-5 w-5 text-red-700 dark:text-red-400"
                    viewBox="0 0 20 20"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path
                      fillRule="evenodd"
                      d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.28 7.22a.75.75 0 00-1.06 1.06L8.94 10l-1.72 1.72a.75.75 0 101.06 1.06L10 11.06l1.72 1.72a.75.75 0 101.06-1.06L11.06 10l1.72-1.72a.75.75 0 00-1.06-1.06L10 8.94 8.28 7.22z"
                      clipRule="evenodd"
                    />
                  </svg>
                </div>
                <div className="ml-3">
                  <p className="text-sm font-medium text-red-800 dark:text-red-400">{error?.trim() || oauthError}</p>
                </div>
              </div>
            </div>
          )}

          {/* The department's provider comes first. The password stays one tap away
              for a member without a matching account and for a provider outage. */}
          {hasOAuthEnabled && (
            <>
              <div className="grid grid-cols-1 gap-3">
                {oauthConfig.googleEnabled && (
                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={isLoading}
                    className="btn-secondary text-theme-text-muted inline-flex w-full justify-center text-sm font-medium shadow-xs focus:ring-offset-2 disabled:cursor-not-allowed"
                  >
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path
                        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        fill="#4285F4"
                      />
                      <path
                        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        fill="#34A853"
                      />
                      <path
                        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                        fill="#FBBC05"
                      />
                      <path
                        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        fill="#EA4335"
                      />
                    </svg>
                    <span className="ml-2">Sign in with Google</span>
                  </button>
                )}

                {oauthConfig.microsoftEnabled && (
                  <button
                    type="button"
                    onClick={handleMicrosoftLogin}
                    disabled={isLoading}
                    className="btn-secondary text-theme-text-muted inline-flex w-full justify-center text-sm font-medium shadow-xs focus:ring-offset-2 disabled:cursor-not-allowed"
                  >
                    <svg className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                      <path d="M11.4 24H0V12.6h11.4V24z" fill="#F1511B" />
                      <path d="M24 24H12.6V12.6H24V24z" fill="#80CC28" />
                      <path d="M11.4 11.4H0V0h11.4v11.4z" fill="#00ADEF" />
                      <path d="M24 11.4H12.6V0H24v11.4z" fill="#FBBC09" />
                    </svg>
                    <span className="ml-2">Sign in with Microsoft</span>
                  </button>
                )}

                {oauthConfig.authentikEnabled && (
                  <button
                    type="button"
                    onClick={handleAuthentikLogin}
                    disabled={isLoading}
                    className="btn-secondary text-theme-text-muted inline-flex w-full justify-center text-sm font-medium shadow-xs focus:ring-offset-2 disabled:cursor-not-allowed"
                  >
                    <KeyRound className="h-5 w-5" aria-hidden="true" />
                    <span className="ml-2">Sign in with Authentik SSO</span>
                  </button>
                )}
              </div>

              {/* A rule on each side, not one behind the label: the page is a
                  gradient, so no label background can hide a line passing under it. */}
              {showPasswordForm ? (
                <div className="flex items-center gap-3 text-sm">
                  <div className="border-theme-input-border flex-1 border-t" aria-hidden="true" />
                  <span className="text-theme-text-muted">Or use your password</span>
                  <div className="border-theme-input-border flex-1 border-t" aria-hidden="true" />
                </div>
              ) : (
                <div className="text-center text-sm">
                  <button
                    type="button"
                    onClick={() => setPasswordOpened(true)}
                    className="text-theme-text-secondary hover:text-theme-text-primary focus:ring-theme-focus-ring touch:min-h-11 inline-flex items-center rounded-sm px-1 font-medium underline focus:ring-2 focus:outline-hidden"
                  >
                    Sign in with a password
                  </button>
                </div>
              )}
            </>
          )}

          {showPasswordForm && (
            <>
              <div className="-space-y-px rounded-md shadow-xs">
                <div>
                  <label htmlFor="username" className="sr-only">
                    Username or Email
                  </label>
                  <input
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    ref={usernameRef}
                    id="username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    required
                    aria-invalid={formErrors.username ? 'true' : 'false'}
                    aria-describedby={formErrors.username ? 'username-error' : undefined}
                    className={`touch:min-h-11 relative block w-full appearance-none rounded-none border px-3 py-2 ${
                      formErrors.username ? 'border-red-300' : 'border-theme-input-border'
                    } bg-theme-input-bg placeholder-theme-text-muted text-theme-text-primary focus:ring-theme-focus-ring focus:border-theme-focus-ring rounded-t-md focus:z-10 focus:ring-2 focus:outline-hidden sm:text-sm`}
                    placeholder="Username or Email"
                    value={formData.username}
                    onChange={handleChange}
                    disabled={isLoading}
                  />
                  {formErrors.username && (
                    <p id="username-error" className="mt-1 text-sm text-red-600" role="alert" aria-live="assertive">
                      {formErrors.username}
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="password" className="sr-only">
                    Password
                  </label>
                  <input
                    ref={passwordRef}
                    id="password"
                    name="password"
                    type="password"
                    autoComplete="current-password"
                    required
                    aria-invalid={formErrors.password ? 'true' : 'false'}
                    aria-describedby={formErrors.password ? 'password-error' : undefined}
                    className={`touch:min-h-11 relative block w-full appearance-none rounded-none border px-3 py-2 ${
                      formErrors.password ? 'border-red-300' : 'border-theme-input-border'
                    } bg-theme-input-bg placeholder-theme-text-muted text-theme-text-primary focus:ring-theme-focus-ring focus:border-theme-focus-ring rounded-b-md focus:z-10 focus:ring-2 focus:outline-hidden sm:text-sm`}
                    placeholder="Password"
                    value={formData.password}
                    onChange={handleChange}
                    disabled={isLoading}
                  />
                  {formErrors.password && (
                    <p id="password-error" className="mt-1 text-sm text-red-600" role="alert" aria-live="assertive">
                      {formErrors.password}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center justify-end">
                <div className="text-sm">
                  <a
                    href="/forgot-password"
                    className="text-theme-text-secondary hover:text-theme-text-primary focus:ring-theme-focus-ring touch:min-h-11 inline-flex items-center rounded-sm px-1 font-medium underline focus:ring-2 focus:outline-hidden"
                  >
                    Forgot your password?
                  </a>
                </div>
              </div>

              {lockoutRemaining > 0 && (
                <div
                  className="rounded-md border border-yellow-200 bg-yellow-50 p-4 dark:border-yellow-500/30 dark:bg-yellow-500/10"
                  role="alert"
                  aria-live="polite"
                >
                  <p className="text-sm font-medium text-yellow-800 dark:text-yellow-400">
                    Too many failed attempts. Try again in {lockoutRemaining} second{lockoutRemaining !== 1 ? 's' : ''}.
                  </p>
                </div>
              )}

              <div>
                <button
                  type="submit"
                  disabled={isLoading || lockoutRemaining > 0}
                  className="btn-primary group relative flex w-full justify-center rounded-md text-sm font-medium disabled:cursor-not-allowed"
                >
                  {isLoading ? (
                    <>
                      <svg
                        className="text-theme-text-primary mr-3 -ml-1 h-5 w-5 animate-spin"
                        xmlns="http://www.w3.org/2000/svg"
                        fill="none"
                        viewBox="0 0 24 24"
                        aria-hidden="true"
                      >
                        <circle
                          className="opacity-25"
                          cx="12"
                          cy="12"
                          r="10"
                          stroke="currentColor"
                          strokeWidth="4"
                        ></circle>
                        <path
                          className="opacity-75"
                          fill="currentColor"
                          d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                        ></path>
                      </svg>
                      Signing in…
                    </>
                  ) : lockoutRemaining > 0 ? (
                    `Wait ${lockoutRemaining}s`
                  ) : (
                    'Sign in'
                  )}
                </button>
              </div>
            </>
          )}

          <div className="mt-4 text-center">
            <p className="text-theme-text-secondary text-sm">Need an account? Contact your department administrator.</p>
          </div>
        </form>
      </div>

      <footer className="absolute right-0 bottom-0 left-0 py-4 text-center">
        <p className="text-theme-text-muted text-sm">
          &copy; {new Date().getFullYear()} {branding.name || 'Your Organization'}. All rights reserved.
        </p>
        <p className="text-theme-text-muted mt-1 text-xs">
          Powered by The Logbook
          <span className="mx-2">&middot;</span>
          <Link to="/privacy" className="touch:min-h-11 inline-flex items-center hover:underline">
            Privacy
          </Link>
          <span className="mx-2">&middot;</span>
          <Link to="/terms" className="touch:min-h-11 inline-flex items-center hover:underline">
            Terms
          </Link>
        </p>
      </footer>
    </main>
  );
};
