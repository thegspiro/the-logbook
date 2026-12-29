import { expect, test, type Locator, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';

/**
 * Short 8HF — "Checking and Forcing an Update Yourself", on a phone, in
 * My Account → App (components/settings/AppVersionSection.tsx).
 *
 * Installed version shows the bundle's build id and release date. Check for
 * updates fetches /version.json, which here names the same build, so the
 * section says "This device is running the version your server has." Force
 * refresh asks first in "Force refresh this device?"; confirmed with the
 * server unreachable, forceAppRefresh refuses (canReachServer needs a
 * parseable /version.json) and the section says "Cannot reach the server —
 * nothing was cleared."
 *
 * The dev server stamps a random build id and its own start time into the
 * bundle (vite.config.ts `define`), so the module that reads them is served
 * with a fixed, made-up id and a release three days back. /version.json is
 * mocked: it answers with that id for the check, then fails for the force
 * refresh. Neither action writes to the API, so the capture asserts the
 * version requests instead, and that the refusal really left the device
 * alone: a Cache Storage entry and the stored department name both survive,
 * and the page was not reloaded.
 *
 * Every GET under /api/v1 that reaches signIn's catch-all ({}) is recorded
 * and fails the capture.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const BUILD_ID = '1a2b3c4d5e6f7a8b';
const SHOWN_ID = BUILD_ID.slice(0, 12);
const SENTINEL_CACHE = 'workbox-precache-v2-demo';

const state = {
  server: 'current' as 'current' | 'down',
  versionChecks: [] as ('current' | 'down')[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const seen = (l: Locator) => l.locator('visible=true').first();

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hf-force-refresh', async ({ page }) => {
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

  const morning = zoned(zoneDay(0), 10, 0);
  const released = zoned(zoneDay(-3), 18, 42);
  const releasedShown = new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: ZONE,
  }).format(released);

  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET')
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
  });
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(morning);
  await signIn(page);

  await page.route(
    (url) => url.pathname.endsWith('/src/utils/appVersion.ts'),
    async (route) => {
      const res = await route.fetch();
      const source = (await res.text())
        .split('__BUILD_ID__')
        .join(JSON.stringify(BUILD_ID))
        .split('__BUILD_TIME__')
        .join(JSON.stringify(released.toISOString()));
      return route.fulfill({ response: res, body: source });
    }
  );
  await page.route('**/version.json', async (route) => {
    state.versionChecks.push(state.server);
    if (state.server === 'down') return route.abort('internetdisconnected');
    return json(route, { buildId: BUILD_ID, builtAt: released.toISOString(), version: '1.0.0-rc.2' });
  });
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
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/users/me/email-choices**', (route) =>
    json(route, { email_notifications: true, choices: [], always_sent: [] })
  );
  await page.route('**/api/v1/notifications/push/config', (route) => json(route, { enabled: false, public_key: null }));
  // My Account opens on the Account form, which loads the member's record.
  await page.route('**/api/v1/users/*/with-roles**', (route) =>
    json(route, {
      ...TEST_USER,
      organization_id: 'org-1',
      full_name: `${TEST_USER.first_name} ${TEST_USER.last_name}`,
      membership_number: '100',
      status: 'active',
      mobile: '555-0142',
      emergency_contacts: [],
      roles: [],
    })
  );

  await page.goto('/account');
  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'Account sections' });
  const appTab = sections.getByRole('button', { name: 'App', exact: true });
  await appTab.waitFor({ state: 'attached' });
  await settle(page);

  // Stand-ins for what Force refresh would delete: an entry in Cache Storage
  // (the precache) and the stored department name (AppLayout's branding copy).
  await page.evaluate(async (name) => {
    const cache = await caches.open(name);
    await cache.put('/demo-sentinel', new Response('kept'));
    localStorage.setItem('departmentName', 'Oakville Fire Department');
    (window as unknown as { __notReloaded: boolean }).__notReloaded = true;
  }, SENTINEL_CACHE);

  const installed = main.getByText('Installed version', { exact: true });
  const checkButton = main.getByRole('button', { name: 'Check for updates' });
  const forceButton = main.getByRole('button', { name: 'Force refresh', exact: true });
  const current = main.getByText('This device is running the version your server has.');
  const dialog = page.getByRole('dialog', { name: 'Force refresh this device?' });

  await recordShots(page, '8hf-force-refresh', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1400);
      await sections.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: 'smooth' }));
      await page.waitForTimeout(900);
      await tap(page, appTab);
      await expect(appTab).toHaveAttribute('aria-current', 'page');
      await expect(page).toHaveURL(/[?&]tab=app\b/);
      await main.getByRole('heading', { name: 'App Version' }).waitFor();
      await settle(page);
    });

    await shot('version', async () => {
      await expect(main.locator('code', { hasText: SHOWN_ID })).toBeVisible();
      await expect(main.getByText(`Released ${releasedShown}`)).toBeVisible();
      await centre(page, installed);
      await page.waitForTimeout(800);
    });

    await shot('check', async () => {
      await centre(page, checkButton);
      await page.waitForTimeout(600);
      const before = state.versionChecks.length;
      await tap(page, checkButton);
      await expect(current).toBeVisible();
      expect(state.versionChecks.length).toBe(before + 1);
      expect(state.versionChecks.at(-1)).toBe('current');
      await expect(seen(page.getByText("You're on the latest version."))).toBeVisible();
    });

    await shot('current', async () => {
      await centre(page, current);
      await page.waitForTimeout(1200);
    });

    await shot('force', async () => {
      await centre(page, forceButton);
      await page.waitForTimeout(700);
      await tap(page, forceButton);
      await dialog.waitFor();
      await expect(dialog.getByRole('button', { name: 'Keep browsing' })).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('safe', async () => {
      await expect(dialog).toContainText('You stay signed in, and anything saved offline but not yet synced is kept.');
      await page.waitForTimeout(1500);
    });

    await shot('refuse', async () => {
      state.server = 'down';
      const before = state.versionChecks.length;
      await tap(page, dialog.getByRole('button', { name: 'Force refresh', exact: true }));
      await expect(seen(page.getByText('Cannot reach the server — nothing was cleared.'))).toBeVisible();
      const alert = main
        .getByRole('alert')
        .filter({ hasText: 'The server could not be reached, so nothing was cleared.' });
      await expect(alert).toBeVisible();
      expect(state.versionChecks.slice(before)).toEqual(['down']);
      await expect(forceButton).toBeEnabled();
      await centre(page, alert);
      await page.waitForTimeout(800);
    });
  });

  // The refusal touched nothing: the precache stand-in, the stored branding
  // and the page itself are all still there.
  const after = await page.evaluate(
    async (name) => ({
      caches: await caches.keys(),
      entry: await (await caches.open(name)).match('/demo-sentinel').then((r) => r?.text()),
      department: localStorage.getItem('departmentName'),
      session: localStorage.getItem('has_session'),
      notReloaded: (window as unknown as { __notReloaded?: boolean }).__notReloaded === true,
    }),
    SENTINEL_CACHE
  );
  expect(after).toEqual({
    caches: expect.arrayContaining([SENTINEL_CACHE]) as unknown,
    entry: 'kept',
    department: 'Oakville Fire Department',
    session: '1',
    notReloaded: true,
  });
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
