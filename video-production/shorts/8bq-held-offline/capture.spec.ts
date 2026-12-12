import { test, type Locator, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, offCamera, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Short 8BQ — "Offline Items On Hold — Send As Me or Discard".
 *
 * On a phone. Three entries are written straight into this browser's offline
 * queue the way a build from before FE3-34-5 wrote them: no owner. The app
 * holds them and shows its notice. Send as me opens its warning and is kept on
 * hold; Discard is confirmed, and the capture asserts the queue is then empty.
 * Nothing is sent: the entries never leave the device.
 */

const DB = 'logbook-offline-generic';
const STORE = 'pendingMutations';

async function seedUntagged(page: Page) {
  await page.evaluate(
    ({ db, store }) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open(db, 1);
        open.onupgradeneeded = () => {
          if (!open.result.objectStoreNames.contains(store)) open.result.createObjectStore(store, { keyPath: 'id' });
        };
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const tx = open.result.transaction(store, 'readwrite');
          const day = 24 * 60 * 60 * 1000;
          const base = Date.now() - 9 * day;
          const entries = [
            { kind: 'training-submission', url: '/api/v1/training/submissions', label: 'Training submission' },
            { kind: 'training-submission', url: '/api/v1/training/submissions', label: 'Training submission' },
            { kind: 'event-rsvp', url: '/api/v1/events/rsvp', label: 'Event RSVP' },
          ];
          entries.forEach((e, i) =>
            tx.objectStore(store).put({ id: `legacy-${i}`, ...e, body: {}, queuedAt: base + i * day, retries: 0 })
          );
          tx.oncomplete = () => {
            open.result.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error ?? new Error('write failed'));
        };
      }),
    { db: DB, store: STORE }
  );
}

async function queued(page: Page): Promise<number> {
  return page.evaluate(
    ({ db, store }) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open(db, 1);
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const req = open.result.transaction(store, 'readonly').objectStore(store).count();
          req.onsuccess = () => {
            open.result.close();
            resolve(req.result);
          };
          req.onerror = () => reject(req.error ?? new Error('count failed'));
        };
      }),
    { db: DB, store: STORE }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8bq-held-offline', async ({ page }) => {
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page);
  // The first load records this member as the device's; the reload after
  // seeding is then a page refresh by the same member, which purges nothing.
  await page.goto('/dashboard');
  await settle(page);
  await seedUntagged(page);
  await page.reload();
  await settle(page);

  const seen = (loc: Locator) => loc.locator('visible=true').first();
  const notice = page.locator('section[aria-labelledby="held-offline-items-title"]');
  const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'));

  await recordShots(page, '8bq-held-offline', async (shot) => {
    await shot('banner', async () => {
      const title = seen(notice.getByRole('heading', { name: '3 offline items are on hold' }));
      await title.waitFor();
      await centre(page, title);
    });
    await shot('older', async () => {
      await seen(notice.getByText(/2 training submissions, 1 event RSVP/)).waitFor();
      await page.waitForTimeout(800);
    });
    await shot('send', async () => {
      await tap(page, seen(notice.getByRole('button', { name: 'Send as me' })));
      await seen(dialog.getByText(/will be sent under your name/)).waitFor();
      await page.waitForTimeout(2600);
      await tap(page, seen(dialog.getByRole('button', { name: 'Keep on hold' })));
      await dialog.waitFor({ state: 'hidden' });
      if ((await queued(page)) !== 3) throw new Error('Keep on hold changed the queue');
    });
    await shot('discard', async () => {
      await tap(page, seen(notice.getByRole('button', { name: 'Discard' })));
      await seen(dialog.getByText(/deleted from this device and never sent/)).waitFor();
      await page.waitForTimeout(2200);
      await tap(page, seen(dialog.getByRole('button', { name: 'Discard' })));
      await seen(page.getByText('Held items discarded')).waitFor();
      await notice.waitFor({ state: 'detached' });
      if ((await queued(page)) !== 0) throw new Error('the held items are still queued');
      await page.waitForTimeout(1200);
    });
  });
});
