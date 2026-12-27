/* global self, clients */
/**
 * Web Push handlers, concatenated into the generated service worker at build
 * time by `inlinePushWorkerPlugin` in vite.config.ts.
 *
 * This lives as a separate plain-JS file rather than a custom service worker so
 * the build can stay on Workbox's generateSW mode — switching to injectManifest
 * to add two event listeners would mean hand-maintaining the precache and
 * runtime-caching rules that config already expresses.
 *
 * It is inlined rather than pulled in with `importScripts` because that request
 * is a single point of failure for the whole worker: when it fails, the
 * generated worker's module factory aborts before it can precache or claim the
 * page, and the device stays pinned to the previous build. See the plugin for
 * the full account.
 *
 * The file is still deployed at /push-sw.js: service workers installed before
 * the switch to inlining continue to import it, and they keep working until
 * their next successful update.
 *
 * Payloads are JSON produced by PushService.send_to_user:
 *   { title, body, url, tag }
 */

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload;
  try {
    payload = event.data.json();
  } catch {
    // A push with a non-JSON body is not ours; showing raw text would leak
    // whatever it contains into a notification.
    return;
  }

  const title = payload.title || 'The Logbook';
  const options = {
    body: payload.body || '',
    icon: '/pwa-192x192.png',
    // Android draws only this image's transparency, in one colour.
    badge: '/notification-badge.png',
    // Collapses repeat notifications of the same kind rather than stacking
    // twelve "shift reminder" banners on the lock screen.
    tag: payload.tag || 'logbook',
    renotify: true,
    data: { url: payload.url || '/notifications?tab=inbox' },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

/**
 * Asks an open page to go to `url` itself. The page knows whether it holds
 * entries nobody has saved and can ask first; `client.navigate` cannot, and
 * reloads the whole app over them. Resolves false when nothing answers: a
 * build from before the page listened (`NotificationNavigator`), or an app
 * still loading. The wait is long because a phone may need a moment to wake a
 * page it had suspended, and giving up early loses what it held.
 */
function askPageToOpen(client, url) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    const giveUp = setTimeout(() => resolve(false), 3000);
    channel.port1.onmessage = () => {
      clearTimeout(giveUp);
      resolve(true);
    };
    client.postMessage({ type: 'logbook:open-notification', url }, [channel.port2]);
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil(
    (async () => {
      const windowClients = await clients.matchAll({
        type: 'window',
        includeUncontrolled: true,
      });

      // Prefer focusing an already-open window over opening a second copy of
      // the app, which on mobile leaves the user with duplicate task entries.
      for (const client of windowClients) {
        if ('focus' in client) {
          await client.focus();
          if (!(await askPageToOpen(client, target)) && 'navigate' in client) {
            try {
              await client.navigate(target);
            } catch {
              // Cross-origin or otherwise not navigable — focus alone is fine.
            }
          }
          return;
        }
      }

      if (clients.openWindow) await clients.openWindow(target);
    })()
  );
});
