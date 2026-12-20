import { expect, test, type Page, type Route } from '@playwright/test';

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
  zoned,
  zoneDay,
} from '../../lib/recorder';

/**
 * Short 8DC — "When a List Won't Load", on a phone, as a member on
 * Inventory → My Issued Gear.
 *
 * GET /inventory/users/{id}/inventory answers as the backend's
 * `unhandled_exception_handler` answers a server fault: 500 with
 * {detail: "Internal server error", code: "LB-SYS-001", reference}, the
 * reference a 16-hex request id. The page shows `LoadErrorAlert` (the
 * message through `getErrorMessage`, so with the code and reference, and
 * Try again) in place of the tiles and both lists; the capture asserts that
 * "Nothing has been issued to you yet." and the "Issued to me" tile are absent.
 *
 * Try again is asserted to send exactly one more GET to the same member's
 * inventory, and that one is answered with the member's gear (two
 * assignments and a pool issuance, plus one temporary loan), which the page
 * then lists with its tiles. The page sends no writes. Every GET the signIn
 * fixtures' catch-all answers with `{}` is recorded and fails the capture.
 */

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

const REFERENCE = '3f2a9c1e44aa0b12';
const FAULT = { detail: 'Internal server error', code: 'LB-SYS-001', reference: REFERENCE };
const SHOWN_ERROR = `Internal server error (Error code: LB-SYS-001, reference ${REFERENCE})`;
const INVENTORY_PATH = `/api/v1/inventory/users/${TEST_USER.id}/inventory`;

const at = (days: number, hour = 10) => zoned(zoneDay(days), hour, 0).toISOString();

const INVENTORY = {
  permanent_assignments: [
    {
      assignment_id: 'a-coat',
      item_id: 'g-coat',
      item_name: 'Turnout Coat',
      serial_number: 'TC-0142',
      condition: 'good',
      assigned_date: at(-420),
      category_name: 'PPE',
    },
    {
      assignment_id: 'a-helmet',
      item_id: 'g-helmet',
      item_name: 'Structural Helmet',
      asset_tag: 'HLM-0088',
      condition: 'good',
      assigned_date: at(-420),
      category_name: 'PPE',
    },
    {
      assignment_id: 'a-radio',
      item_id: 'g-radio',
      item_name: 'Portable Radio',
      serial_number: 'PR-5521',
      asset_tag: 'RAD-017',
      condition: 'fair',
      assigned_date: at(-200),
      category_name: 'Communications',
    },
  ],
  active_checkouts: [
    {
      checkout_id: 'co-light',
      item_id: 'g-light',
      item_name: 'Spare Flashlight',
      checked_out_at: at(-2, 9),
      expected_return_at: at(5, 17),
      is_overdue: false,
    },
  ],
  issued_items: [],
};

const state = {
  failing: true,
  gets: [] as string[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['inventory'], module_settings: {} })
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
  await page.route(
    (url) => url.pathname === INVENTORY_PATH,
    (route) => {
      const req = route.request();
      if (req.method() !== 'GET') return json(route, { detail: 'unexpected' }, 405);
      state.gets.push(new URL(req.url()).pathname);
      return state.failing ? json(route, FAULT, 500) : json(route, INVENTORY);
    }
  );
  await page.route(
    (url) => url.pathname === '/api/v1/inventory/requests',
    (route) => json(route, { requests: [], total: 0, skip: 0, limit: 25 })
  );
  await page.route('**/api/v1/inventory/return-requests**', (route) => json(route, []));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dc-lists-that-fail-to-load', async ({ page }) => {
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
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/inventory') && r.method() !== 'GET') state.writes.push(`${r.method()} ${r.url()}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(zoned(zoneDay(0), 10, 0));
  await signIn(page, { permissions: ['inventory.view'] });
  await mock(page);
  await page.goto('/inventory/my-equipment');
  await settle(page);

  const main = page.getByRole('main');
  const alert = main.getByRole('alert').filter({ hasText: SHOWN_ERROR });
  const tryAgain = alert.getByRole('button', { name: 'Try again' });
  await alert.waitFor();
  await expect(main.getByText('Nothing has been issued to you yet.')).toHaveCount(0);
  await expect(main.getByText('Issued to me', { exact: true })).toHaveCount(0);
  await expect(main.getByText('Active Temporary Loans')).toHaveCount(0);
  const failedGets = state.gets.length;
  expect(failedGets).toBeGreaterThan(0);

  await recordShots(page, '8dc-lists-that-fail-to-load', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });

    await shot('reason', async () => {
      await centre(page, alert);
      await expect(tryAgain).toBeVisible();
      await page.waitForTimeout(600);
    });

    await shot('before', async () => {
      await page.waitForTimeout(400);
    });

    await shot('retry', async () => {
      state.failing = false;
      await tap(page, tryAgain);
      await expect.poll(() => state.gets.length).toBe(failedGets + 1);
      expect(state.gets).toEqual(Array(failedGets + 1).fill(INVENTORY_PATH));
      await expect(alert).toHaveCount(0);
      await expect(main.getByText('Issued to me', { exact: true })).toBeVisible();
      await page.waitForTimeout(300);
    });

    await shot('loaded', async () => {
      await expect(main.getByRole('link', { name: 'Turnout Coat' })).toBeVisible();
      await centre(page, main.getByRole('link', { name: 'Portable Radio' }));
      await page.waitForTimeout(1200);
      await centre(page, main.getByRole('link', { name: 'Spare Flashlight' }));
    });

    await shot('other', async () => {
      await page.waitForTimeout(400);
    });
  });

  expect(state.gets.length).toBe(failedGets + 1);
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
