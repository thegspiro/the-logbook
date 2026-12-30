/** The Web Lock every tab and the service worker hold while renewing a session. */
export const REFRESH_LOCK = 'logbook-session-refresh';

const MAX_WAIT_MS = 10_000;

/**
 * Run a session renewal while no other tab is running one.
 *
 * Each renewal replaces the refresh token, and the server reads a replaced one
 * as stolen and ends every session. Two tabs share one cookie jar, so a tab
 * that waits its turn sends the new token. `fn` must read the cookies itself,
 * once it runs. Without locks, or after waiting too long for a tab that hung,
 * it runs anyway.
 */
export async function withRefreshLock<T>(fn: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  if (!locks) return fn();
  let started = false;
  try {
    return await locks.request(REFRESH_LOCK, { signal: AbortSignal.timeout(MAX_WAIT_MS) }, () => {
      started = true;
      return fn();
    });
  } catch (err: unknown) {
    if (started) throw err;
    return fn();
  }
}
