import { useEffect } from 'react';
import { useNavigate } from 'react-router';
import { useConfirm } from '../contexts/ConfirmContext';
import { clearCache } from '../utils/apiCache';
import { openPage, reloadPage } from '../utils/browserNavigation';
import { mayHaveUnsavedEntries } from '../utils/unsavedEntries';

/** Sent by the `notificationclick` handler in public/push-sw.js. */
const OPEN_NOTIFICATION = 'logbook:open-notification';

/** The in-app path a message asks for, or null for anything else. */
function requestedPath(data: unknown): string | null {
  if (!data || typeof data !== 'object' || !('type' in data) || !('url' in data)) return null;
  if (data.type !== OPEN_NOTIFICATION || typeof data.url !== 'string') return null;
  try {
    const url = new URL(data.url, window.location.origin);
    return url.origin === window.location.origin ? `${url.pathname}${url.search}${url.hash}` : null;
  } catch {
    return null;
  }
}

/**
 * Opens the page a tapped push notification points at, inside the running app.
 *
 * The service worker used to do this itself with a full page load, which
 * discarded whatever the member had typed. It now hands the path over and
 * falls back to that load only when no reply comes, so the reply is sent before
 * anything is asked: a member reading the question must not be reloaded.
 */
export function NotificationNavigator(): null {
  const navigate = useNavigate();
  const { confirm } = useConfirm();

  useEffect(() => {
    const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : undefined;
    if (!worker) return;

    const onMessage = (event: MessageEvent) => {
      const path = requestedPath(event.data);
      if (!path) return;
      event.ports[0]?.postMessage('received');

      void (async () => {
        const { pathname, search, hash } = window.location;
        const alreadyThere = path === `${pathname}${search}${hash}`;
        if (mayHaveUnsavedEntries()) {
          if (alreadyThere) return;
          const leave = await confirm({
            title: 'Open the notification?',
            message: 'Anything you have entered here and not saved will be lost.',
            confirmLabel: 'Open it',
            cancelLabel: 'Stay here',
            variant: 'warning',
          });
          if (!leave) return;
        } else if (alreadyThere) {
          // The notification is usually about something that just changed here.
          reloadPage();
          return;
        }
        // What the notification is about is newer than anything held here.
        clearCache();
        // The same screen at another address (the inbox, from another tab of
        // it) stays mounted, and need not fetch again. A load does.
        if (new URL(path, window.location.origin).pathname === pathname) openPage(path);
        else void navigate(path);
      })();
    };

    worker.addEventListener('message', onMessage);
    return () => worker.removeEventListener('message', onMessage);
  }, [confirm, navigate]);

  return null;
}
