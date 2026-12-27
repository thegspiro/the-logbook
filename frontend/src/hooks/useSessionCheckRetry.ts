import { useEffect } from 'react';
import { useAuthStore } from '../stores/authStore';
import { SESSION_CHECK_RETRY_MS } from '../constants/config';

/**
 * Run the sign-in check again, unless one is running or the server asked for a
 * wait. Pass `background` whenever a person did not ask for it.
 */
export function retrySessionCheck(options?: { background?: boolean }): void {
  const { isLoading, sessionCheckBlocked, sessionCheckRetryAt, loadUser } = useAuthStore.getState();
  if (!sessionCheckBlocked || isLoading || Date.now() < sessionCheckRetryAt) return;
  void loadUser(options);
}

/**
 * While the last sign-in check got no answer, keep checking until one does.
 *
 * Used by `NoSignalScreen` when nobody is loaded yet, and by `AppLayout` for a
 * member whose profile could not be refreshed: until it is, a route gate such
 * as the two-factor requirement still reads the old profile.
 */
export function useSessionCheckRetry(): void {
  const blocked = useAuthStore((s) => s.sessionCheckBlocked !== null);

  useEffect(() => {
    if (!blocked) return undefined;
    const retry = () => {
      if (document.visibilityState !== 'hidden') retrySessionCheck({ background: true });
    };
    // The browser's `online` event only reports that a network is attached: a
    // phone in a dead spot can stay "online" throughout, so the timer is what
    // finds the signal coming back. A phone also freezes timers while the app
    // is in the background, hence the check on return.
    const timer = window.setInterval(retry, SESSION_CHECK_RETRY_MS);
    window.addEventListener('online', retry);
    document.addEventListener('visibilitychange', retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('online', retry);
      document.removeEventListener('visibilitychange', retry);
    };
  }, [blocked]);
}
