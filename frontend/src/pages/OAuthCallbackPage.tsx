import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { markSignInPending, useAuthStore } from '../stores/authStore';
import { providerReturnSearch, signInLanding } from '../utils/postLoginRedirect';

/**
 * Landing page for the Google and Microsoft OAuth redirects.
 *
 * By the time the browser reaches this route, the backend callback has already
 * verified the provider identity and set the httpOnly auth cookies. This page just
 * needs to mark the local session flag and hydrate the user, then send them on.
 *
 * The backend redirects failures to /login?error=... instead of here, so any
 * failure that reaches this page means loadUser() couldn't establish a session.
 */
export const OAuthCallbackPage: React.FC = () => {
  const navigate = useNavigate();
  const loadUser = useAuthStore((s) => s.loadUser);
  const [failed, setFailed] = useState(false);
  // StrictMode mounts effects twice in dev; guard so we only run once.
  const ran = useRef(false);

  const finish = useCallback(async () => {
    setFailed(false);
    // A sign-in, not a refresh — and this page is the only place that can
    // say so, because the provider redirect reloaded the whole app and took
    // the store's own flag with it. The device-owner purge depends on the
    // distinction: without this, an OAuth sign-in on a shared station
    // silently inherits the previous member's drafts and queued work.
    markSignInPending();
    // The httpOnly cookies are set; tell loadUser a session may exist.
    localStorage.setItem('has_session', '1');
    try {
      await loadUser();
    } catch {
      // loadUser clears has_session on failure; fall through to the check.
    }
    const { isAuthenticated, user } = useAuthStore.getState();
    if (isAuthenticated) {
      const landing = signInLanding(user, null, providerReturnSearch());
      void navigate(landing.to, landing.state ? { replace: true, state: landing.state } : { replace: true });
    } else {
      setFailed(true);
    }
  }, [loadUser, navigate]);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;

    // MFA-enabled OAuth accounts receive a pending challenge rather than
    // session cookies.  Fragments are not sent to the server; remove the token
    // from browser history immediately, then reuse the normal login MFA form.
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    const mfaToken = fragment.get('mfa_token');
    if (mfaToken) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
      useAuthStore.setState({
        mfaRequired: true,
        mfaToken,
        error: null,
        isLoading: false,
      });
      void navigate({ pathname: '/login', search: providerReturnSearch() }, { replace: true });
      return;
    }

    void finish();
  }, [finish, navigate]);

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="from-theme-bg-from via-theme-bg-via to-theme-bg-to flex min-h-screen items-center justify-center bg-linear-to-br p-4"
    >
      <div className="card w-full max-w-md p-8 text-center">
        {failed ? (
          <>
            <h1 className="text-theme-text-primary mb-3 text-2xl font-bold">Sign-in could not be completed</h1>
            <p className="text-theme-text-secondary mb-6">
              We couldn&apos;t finish signing you in. If the server was busy, trying again is enough. If not, go back
              and sign in once more.
            </p>
            <div className="flex flex-wrap justify-center gap-3">
              <button type="button" onClick={() => void finish()} className="btn-primary">
                Try again
              </button>
              <button
                type="button"
                onClick={() => void navigate({ pathname: '/login', search: providerReturnSearch() }, { replace: true })}
                className="btn-secondary"
              >
                Back to sign in
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="border-theme-surface-border mx-auto mb-4 inline-block h-8 w-8 animate-spin rounded-full border-2 border-t-transparent" />
            <p className="text-theme-text-secondary">Completing sign-in&hellip;</p>
          </>
        )}
      </div>
    </main>
  );
};
