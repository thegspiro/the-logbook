import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import type { TrainingSubmissionCreate } from '../../../frontend/src/types/training';
import {
  SCALE,
  SCREEN,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8HK — "Signing Out on a Shared Station Clears Queued Work", on a
 * phone.
 *
 * With the device offline, a training submission and an event RSVP are made
 * through the app's own services (trainingSubmissionService.createSubmission
 * and eventService.createOrUpdateRSVP, imported from the dev server, so the
 * same module instances the page runs), which queue them in IndexedDB the way
 * the Submit Training form and the RSVP button do with no signal. That is
 * done off camera; the menu then shows "Offline · 2 pending".
 *
 * The connection comes back, the sync engine sends both, and the server
 * answers 502 (restarting behind its proxy, say). A 502 is neither retried by
 * the API client (only a transient 503 is) nor a strike against an item
 * (genericOfflineQueue.flushOne), so both stay queued and the menu shows
 * "2 pending sync — retry". The member taps Logout and confirms; logout()
 * purges the device (purgeLocalMemberData), and the sign-in page's toast says
 * "2 unsent items were cleared from this device at sign-out to protect your
 * privacy on a shared computer. Re-enter them after signing back in."
 *
 * Asserted: the two entries are in the `logbook-offline-generic` database,
 * owned by the member, before sign-out, and it is empty after; the replays
 * posted exactly the queued bodies; POST /auth/logout ran once; and every GET
 * under /api/v1 that reaches signIn's catch-all ({}) fails the capture.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const DB = 'logbook-offline-generic';
const STORE = 'pendingMutations';
const EVENT_ID = 'evt-business-meeting';
const NOTICE =
  '2 unsent items were cleared from this device at sign-out to protect your privacy on a shared computer. ' +
  'Re-enter them after signing back in.';

type TrainingModule = typeof import('../../../frontend/src/services/trainingServices');
type EventModule = typeof import('../../../frontend/src/services/eventServices');

interface Queued {
  id: string;
  ownerId?: string;
  kind: string;
  url: string;
  body: unknown;
  label: string;
}

const state = {
  replays: [] as { path: string; body: unknown }[],
  logouts: 0,
  unmocked: new Set<string>(),
};

/** What the generic offline queue holds, read straight from IndexedDB. */
async function queued(page: Page): Promise<Queued[]> {
  return page.evaluate(
    ({ db, store }) =>
      new Promise<Queued[]>((resolve, reject) => {
        const open = indexedDB.open(db, 1);
        open.onupgradeneeded = () => {
          if (!open.result.objectStoreNames.contains(store)) open.result.createObjectStore(store, { keyPath: 'id' });
        };
        open.onerror = () => reject(open.error ?? new Error('open failed'));
        open.onsuccess = () => {
          const req = open.result.transaction(store, 'readonly').objectStore(store).getAll();
          req.onsuccess = () => {
            open.result.close();
            resolve(req.result as Queued[]);
          };
          req.onerror = () => reject(req.error ?? new Error('read failed'));
        };
      }),
    { db: DB, store: STORE }
  );
}

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hk-sign-out-clears', async ({ page, context }) => {
  test.setTimeout(240_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const today = zoneDay(0);
  const drill: TrainingSubmissionCreate = {
    course_name: 'Hose Advancement Drill',
    training_type: 'skills_practice',
    completion_date: dayKey(today),
    start_time: '09:00',
    hours_completed: 2,
    location: 'Station 1 Apparatus Floor',
    client_request_id: 'demo-request-0001',
  };
  const rsvp = { status: 'going' as const };

  await prepare(page);
  // A production build runs each effect once; the dev server's StrictMode
  // runs the sign-in page's notice effect twice on mount, and the notice
  // would show as two identical toasts. Served without StrictMode, the page
  // behaves as a department's build does.
  await page.route(
    (url) => url.pathname === '/src/main.tsx',
    async (route) => {
      const res = await route.fetch();
      const source = await res.text();
      if (source.split('React.StrictMode').length !== 2) throw new Error('main.tsx no longer wraps App in StrictMode');
      return route.fulfill({ response: res, body: source.replace('React.StrictMode', 'React.Fragment') });
    }
  );
  await page.clock.setFixedTime(zoned(today, 10, 0));
  await signIn(page);
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'training', 'scheduling', 'notifications'],
      module_settings: {},
    })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/integrations/weather/active-alerts', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/dashboard/widgets**', (route) =>
    json(route, { period: 'month', period_label: 'This month', finance: null, fundraising: null, community: null })
  );
  await page.route('**/api/v1/dashboard/pulse-layout', (route) =>
    json(route, {
      layout: { period: null, cards: [] },
      personal: false,
      organization_default: false,
      personal_layout: null,
    })
  );
  await page.route('**/api/v1/scheduling/eligibility/positions**', (route) =>
    json(route, { positions: ['firefighter'], is_excluded: false })
  );
  await page.route('**/api/v1/medical-screening/compliance/me**', (route) =>
    json(route, { total_requirements: 0, non_compliant_count: 0, days_until_next_expiration: null })
  );
  await page.route('**/api/v1/inventory/users/*/inventory**', (route) =>
    json(route, { permanent_assignments: [], issued_items: [], active_checkouts: [] })
  );
  await page.route('**/api/v1/notifications/my/unread-by-category**', (route) => json(route, { categories: {} }));
  await page.route('**/api/v1/auth/logout', (route) => {
    state.logouts += 1;
    return json(route, { message: 'Logged out' });
  });
  // The server is restarting behind its proxy: it answers 502 and takes nothing.
  await page.route('**/api/v1/training/submissions', (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    state.replays.push({ path: '/training/submissions', body: req.postDataJSON() });
    return json(route, { detail: 'Bad Gateway' }, 502);
  });
  await page.route(`**/api/v1/events/${EVENT_ID}/rsvp`, (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fallback();
    state.replays.push({ path: `/events/${EVENT_ID}/rsvp`, body: req.postDataJSON() });
    return json(route, { detail: 'Bad Gateway' }, 502);
  });

  await page.goto('/dashboard');
  await settle(page);

  // Queued the way the app queues them with no signal.
  await context.setOffline(true);
  await page.evaluate(
    async ({ drill, rsvp, eventId, modules }) => {
      // The dev server's URLs for the modules the page already runs, so these
      // are the same instances: the same signed-in store, the same queue.
      const training = (await import(/* @vite-ignore */ modules.training)) as TrainingModule;
      const events = (await import(/* @vite-ignore */ modules.events)) as EventModule;
      const a = await training.trainingSubmissionService.createSubmission(drill);
      const b = await events.eventService.createOrUpdateRSVP(eventId, rsvp);
      if (a.id !== 'pending-sync' || b.id !== 'pending-sync') throw new Error('the device was not offline');
    },
    {
      drill,
      rsvp,
      eventId: EVENT_ID,
      modules: { training: '/src/services/trainingServices.ts', events: '/src/services/eventServices.ts' },
    }
  );
  // Both were queued in the same fixed-clock millisecond, so the store's
  // order (by id) is not the order they were made in; compare by kind.
  const before = (await queued(page)).sort((a, b) => a.kind.localeCompare(b.kind));
  expect(before.map(({ ownerId, kind, url, body, label }) => ({ ownerId, kind, url, body, label }))).toEqual([
    { ownerId: TEST_USER.id, kind: 'event-rsvp', url: `/events/${EVENT_ID}/rsvp`, body: rsvp, label: 'RSVP: going' },
    {
      ownerId: TEST_USER.id,
      kind: 'training-submission',
      url: '/training/submissions',
      body: drill,
      label: 'Training: Hose Advancement Drill',
    },
  ]);

  const nav = page.getByRole('navigation', { name: 'Main navigation' });
  const offlinePill = nav.getByText('Offline · 2 pending', { exact: true });
  const retryPill = nav.getByRole('button', { name: '2 pending sync. Click to retry now.' });
  const logout = nav.getByRole('button', { name: 'Logout', exact: true });
  const confirm = page.getByRole('dialog', { name: 'Confirm Logout' });

  await recordShots(page, '8hk-sign-out-clears', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await tap(page, seen(page.getByRole('button', { name: /^More/ })));
      await logout.waitFor();
      await page.waitForTimeout(500);
      await centre(page, offlinePill);
    });

    await shot('online', async () => {
      await page.waitForTimeout(600);
      await context.setOffline(false);
      await retryPill.waitFor();
      await expect.poll(() => state.replays.length).toBe(2);
      expect([...state.replays].sort((a, b) => a.path.localeCompare(b.path))).toEqual([
        { path: `/events/${EVENT_ID}/rsvp`, body: rsvp },
        { path: '/training/submissions', body: drill },
      ]);
      expect(await queued(page)).toHaveLength(2);
      await centre(page, retryPill);
    });

    await shot('logout', async () => {
      await centre(page, logout);
      await page.waitForTimeout(500);
      await tap(page, logout);
      await confirm.waitFor();
      await page.waitForTimeout(1200);
      await tap(page, confirm.getByRole('button', { name: 'Logout', exact: true }));
      await page.waitForURL('**/login');
    });

    await shot('cleared', async () => {
      await expect(page.getByText(NOTICE, { exact: true })).toBeVisible();
      await expect(page.getByRole('status').filter({ hasText: 'unsent' })).toHaveCount(1);
      expect(state.logouts).toBe(1);
      expect(await queued(page)).toEqual([]);
    });

    await shot('lesson', async () => {
      await page.waitForTimeout(1000);
    });
  });

  expect(state.replays).toHaveLength(2);
  expect([...state.unmocked]).toEqual([]);
});
