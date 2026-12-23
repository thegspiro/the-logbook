/**
 * This device's Web Push subscription at the boundary between members.
 *
 * A push subscription belongs to the browser profile, not to the member who
 * enabled it, and the server delivers to it by the account that registered it.
 * On a shared station computer that left the previous member's notifications
 * (event titles, certification alerts, officer notices) arriving on a lock
 * screen after they had gone, while the next member's settings read "on" for a
 * subscription the server had filed under someone else.
 *
 * Both functions look the registration up with `getRegistration()` rather than
 * waiting on `navigator.serviceWorker.ready`, which never settles when no
 * worker is registered and would hold the sign-in that awaits it. Both are
 * non-throwing: push is an enhancement, and a failure here must never stop a
 * member signing in.
 */

import api from '../services/apiClient';

async function currentSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || typeof window === 'undefined' || !('PushManager' in window)) return null;
  const registration = await navigator.serviceWorker.getRegistration();
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

/** How long a sign-out or sign-in waits for the push service to answer. */
const RELEASE_TIMEOUT_MS = 3_000;

/**
 * Drop this device's subscription because its member has signed out, or a
 * different member has signed in.
 *
 * Unsubscribing in the browser revokes the endpoint at the push service, which
 * then answers the server's next send with 410; PushService.send_to_user prunes
 * the member's row on that answer. The server is not asked to delete it directly:
 * at both moments the member's own session is over, and unsubscribe is scoped
 * to the caller's own subscriptions. Whoever signs in next turns push on
 * themselves.
 */
export async function releaseDevicePushSubscription(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const released = currentSubscription().then((subscription) => subscription?.unsubscribe());
    await Promise.race([
      released,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, RELEASE_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // Nothing to release, or the browser refused. Sign-in or sign-out carries on.
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Re-register this device with the server for the member signing back in.
 *
 * The server can lose a subscription the browser still holds (a prune after a
 * push-service error, a database restore), and the settings toggle reads only
 * the browser, so it would show "on" for a device that receives nothing. The
 * subscribe endpoint is an idempotent refresh for an endpoint this member
 * already owns.
 */
export async function resyncDevicePushSubscription(): Promise<void> {
  try {
    const subscription = await currentSubscription();
    if (subscription) await api.post('/notifications/push/subscribe', subscription.toJSON());
  } catch {
    // Push not configured on this server, or offline. The next sign-in retries.
  }
}
