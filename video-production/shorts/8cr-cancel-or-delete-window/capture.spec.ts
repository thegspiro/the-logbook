import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { ADMIN_PATH, PERMISSIONS, emptyDashboard, order, settings } from '../../guides/13-store-01-setup/store';

/**
 * Short 8CR — "Cancel a Store Window, or Delete It", on a phone.
 *
 * Department Store › Order Windows holds two windows. Spring hats is a draft
 * that never took an order, so its row offers Delete; it is deleted
 * (DELETE /store/windows/win-spring asserted) and leaves the list. Winter
 * hoodie orders is open with orders in it, so its row offers Cancel window;
 * the confirmation names the payment refusal, and Cancel window posts an empty
 * body to /store/windows/win-winter/cancel (asserted). The row then reads
 * Cancelled with no Open ordering, Cancel window or Delete. On My Orders the
 * member's order sits under Settled orders, marked Cancelled.
 *
 * The button split is StoreWindowsTab's (hasOrders, not orderCount), and the
 * cancel's effects are StorefrontService.cancel_window's. The browser's clock
 * is fixed at 10 AM on the render day. Every name and number is invented.
 */

const NOW = zoned(zoneDay(0), 10, 0);
const iso = (d: Date) => d.toISOString();
const STAMP = iso(zoned(zoneDay(-20), 9, 0));

const orderWindow = (id: string, name: string, status: string, extra: Record<string, unknown> = {}) => ({
  id,
  organizationId: 'org-1',
  name,
  description: null as string | null,
  status,
  opensAt: null as string | null,
  closesAt: null as string | null,
  autoOpen: false,
  autoClose: false,
  expectedDeliveryDate: null as string | null,
  vendorName: null,
  vendorReference: null,
  vendorOrderedAt: null,
  pickupInstructions: null,
  includeAllProducts: true,
  notifyOnOpen: true,
  openedAt: null as string | null,
  closedAt: null,
  cancelledAt: null as string | null,
  notes: null,
  orderCount: 0,
  hasOrders: false,
  totalSales: '0.00',
  outstandingBalance: '0.00',
  offerings: [],
  createdAt: STAMP,
  updatedAt: STAMP,
  ...extra,
});

const WINTER = orderWindow('win-winter', 'Winter hoodie orders', 'open', {
  opensAt: iso(zoned(zoneDay(-6), 8, 0)),
  closesAt: iso(zoned(zoneDay(8), 21, 0)),
  openedAt: iso(zoned(zoneDay(-6), 8, 0)),
  orderCount: 6,
  hasOrders: true,
  totalSales: '254.40',
  outstandingBalance: '254.40',
});
const SPRING = orderWindow('win-spring', 'Spring hats', 'draft', {
  opensAt: iso(zoned(zoneDay(75), 8, 0)),
  closesAt: iso(zoned(zoneDay(89), 21, 0)),
});

/** The member's hoodie order, as My Orders lists it once the window is cancelled. */
const CANCELLED_ORDER = order(
  'ord-hoodie',
  'ORD-2026-0214',
  'Jordan Avery',
  [{ product: 'Station Hoodie', size: 'L', price: '40.00' }],
  {
    windowId: WINTER.id,
    windowName: WINTER.name,
    status: 'cancelled',
    paymentStatus: 'unpaid',
    submittedAt: iso(zoned(zoneDay(-4), 19, 15)),
    cancelledAt: iso(zoned(zoneDay(0), 10, 1)),
    cancellationReason: 'The order window was cancelled',
  }
);

const state = {
  windows: [WINTER, SPRING] as Record<string, unknown>[],
  deleted: [] as string[],
  cancelled: [] as { id: string; body: unknown }[],
  unmocked: new Set<string>(),
};

async function windows(route: Route) {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace(/^\/api\/v1\/store\/windows/, '');
  const method = req.method();
  if (path === '' && method === 'GET') return json(route, state.windows);
  const cancel = /^\/([^/]+)\/cancel$/.exec(path);
  if (cancel && method === 'POST') {
    const id = cancel[1] ?? '';
    state.cancelled.push({ id, body: req.postDataJSON() });
    state.windows = state.windows.map((w) =>
      w.id === id
        ? {
            ...w,
            status: 'cancelled',
            cancelledAt: iso(zoned(zoneDay(0), 10, 1)),
            // The list's rollup leaves cancelled orders out (_order_rollup).
            orderCount: 0,
            totalSales: '0.00',
            outstandingBalance: '0.00',
          }
        : w
    );
    return json(
      route,
      state.windows.find((w) => w.id === id)
    );
  }
  const one = /^\/([^/]+)$/.exec(path);
  if (one && method === 'DELETE') {
    const id = one[1] ?? '';
    state.deleted.push(id);
    state.windows = state.windows.filter((w) => w.id !== id);
    return route.fulfill({ status: 204, body: '' });
  }
  return route.fallback();
}

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['inventory', 'storefront'], module_settings: {} })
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
  await page.route('**/api/v1/store/dashboard', (route) =>
    json(route, { ...emptyDashboard, isEnabled: true, openOrderCount: 6, awaitingPaymentCount: 6 })
  );
  await page.route('**/api/v1/store/settings', (route) => json(route, settings({ isEnabled: true })));
  await page.route('**/api/v1/store/products**', (route) => json(route, []));
  await page.route('**/api/v1/store/windows**', windows);
  await page.route('**/api/v1/store/orders/mine', (route) => json(route, [CANCELLED_ORDER]));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8cr-cancel-or-delete-window', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(`${ADMIN_PATH}?tab=windows`);
  await settle(page);

  const main = page.getByRole('main');
  const winter = main.locator('article').filter({ hasText: WINTER.name });
  const spring = main.locator('article').filter({ hasText: SPRING.name });
  await winter.waitFor();
  await spring.waitFor();
  const dialog = page.getByRole('dialog');

  await recordShots(page, '8cr-cancel-or-delete-window', async (shot) => {
    await shot('hook', async () => {
      await expect(winter.getByRole('button', { name: 'Cancel window' })).toBeVisible();
      await expect(winter.getByRole('button', { name: 'Delete' })).toHaveCount(0);
      await expect(spring.getByRole('button', { name: 'Delete' })).toBeVisible();
      await expect(spring.getByRole('button', { name: 'Cancel window' })).toHaveCount(0);
      await centre(page, winter);
      await page.waitForTimeout(800);
    });

    await shot('delete', async () => {
      await centre(page, spring);
      await page.waitForTimeout(600);
      await tap(page, spring.getByRole('button', { name: 'Delete' }));
      await expect(dialog).toContainText(`Delete ${SPRING.name}?`);
      await expect(dialog).toContainText('This window has no orders, so it is removed entirely.');
      await expect(dialog.getByRole('button', { name: 'Keep window' })).toBeVisible();
      await page.waitForTimeout(2600);
      await tap(page, dialog.getByRole('button', { name: 'Delete window' }));
      await expect.poll(() => state.deleted).toEqual([SPRING.id]);
      await page.getByText(`${SPRING.name} deleted`).waitFor();
      await expect(spring).toHaveCount(0);
    });

    await shot('cancel', async () => {
      await centre(page, winter);
      await page.waitForTimeout(500);
      await tap(page, winter.getByRole('button', { name: 'Cancel window' }));
      await expect(dialog).toContainText(`Cancel ${WINTER.name}?`);
      await expect(dialog.getByRole('button', { name: 'Keep window' })).toBeVisible();
    });

    await shot('money', async () => {
      await expect(dialog).toContainText(
        'If any order has a payment recorded or a payment report waiting, nothing is cancelled and you are told which orders to refund or settle first.'
      );
      await page.waitForTimeout(1000);
    });

    await shot('confirm', async () => {
      await expect(dialog).toContainText(
        'Every order still open in this window is cancelled, and each member is told, by email too if order updates are on. The window cannot be reopened.'
      );
      await page.waitForTimeout(600);
      await tap(page, dialog.getByRole('button', { name: 'Cancel window' }));
      await expect.poll(() => state.cancelled).toEqual([{ id: WINTER.id, body: {} }]);
      await page.getByText(`${WINTER.name} cancelled`).waitFor();
    });

    await shot(
      'closed',
      async () => {
        await winter.getByText('Cancelled', { exact: true }).waitFor();
        await expect(winter.getByRole('button', { name: 'Open ordering' })).toHaveCount(0);
        await expect(winter.getByRole('button', { name: 'Cancel window' })).toHaveCount(0);
        await expect(winter.getByRole('button', { name: 'Delete' })).toHaveCount(0);
        await centre(page, winter);
      },
      async () => {
        // An in-app navigation, as a link would make; page.goto reloads the
        // app and flashes its loading screen.
        await page.evaluate(() => {
          window.history.pushState({}, '', '/store/orders');
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
        await page.getByRole('heading', { name: 'My Orders' }).waitFor();
        await settle(page);
      }
    );

    await shot('member', async () => {
      const settled = main.getByText('Settled orders', { exact: true });
      await settled.waitFor();
      const row = main.getByRole('button').filter({ hasText: CANCELLED_ORDER.orderNumber });
      await expect(row).toContainText(`${WINTER.name} · 1 item · cancelled`);
      await centre(page, row);
      await page.waitForTimeout(900);
      await tap(page, row);
      const card = main.locator('article').filter({ hasText: CANCELLED_ORDER.orderNumber });
      await card.waitFor();
      await expect(card.getByText('Balance due')).toHaveCount(0);
      await centre(page, card);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
