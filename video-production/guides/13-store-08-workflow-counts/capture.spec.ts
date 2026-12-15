import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { ADMIN_PATH, FALL_WINDOW, PERMISSIONS } from '../13-store-01-setup/store';
import { DASHBOARD, NOW, mockStore, state } from '../13-store-05-orders/orders';

/**
 * The Department Store, August 14 insert for Chapter 6 — the overview's
 * order counts as a way into the Orders tab, on a landscape tablet.
 *
 * The overview's Order workflow counts Chapter 6's nine Fall Apparel orders by
 * status (six awaiting payment, one submitted and two ready for pickup, as the
 * seed holds them). The quartermaster selects Ready for pickup; the Orders tab
 * opens with its status
 * filter set, and the list request is asserted to carry that status. The two
 * orders it lists are the two counted, and Riley's is still unpaid. Every name
 * and number is invented.
 */

const SCREEN = { width: 1180, height: 820 };

const counts = (): Record<string, number> => {
  const tally: Record<string, number> = {};
  for (const o of state.orders) tally[o.status] = (tally[o.status] ?? 0) + 1;
  return tally;
};

const activity = (id: string, number: string, name: string, eventType: string, at: string, toStatus?: string) => ({
  id: `act-${id}`,
  orderId: `o${number.slice(-2)}`,
  orderNumber: number,
  customerName: name,
  eventType,
  toStatus: toStatus ?? null,
  createdAt: at,
});

/** The overview as the backend would build it from the seeded orders. */
const dashboard = () => ({
  ...DASHBOARD,
  statusCounts: counts(),
  activeWindow: {
    ...FALL_WINDOW,
    organizationId: 'org-1',
    status: 'open',
    autoOpen: false,
    autoClose: false,
    includeAllProducts: true,
    notifyOnOpen: true,
    orderCount: state.orders.length,
    hasOrders: true,
    totalSales: state.orders.reduce((sum, o) => sum + Number(o.total), 0).toFixed(2),
    outstandingBalance: DASHBOARD.outstandingBalance,
  },
  recentActivity: [
    activity('1', 'ORD-2027-0047', 'Taylor Brooks', 'status_changed', '2027-09-16T22:05:00Z', 'ready_for_pickup'),
    activity('2', 'ORD-2027-0046', 'Riley Chen', 'status_changed', '2027-09-16T22:04:00Z', 'ready_for_pickup'),
    activity('3', 'ORD-2027-0042', 'Alex Tester', 'payment_reported', '2027-09-14T00:40:00Z'),
  ],
  recentOrders: [...state.orders].reverse().slice(0, 5),
});

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-08-workflow-counts', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  // Registered after mockStore, so these win: the dashboard counts the seeded
  // orders, and the list honours the status filter the count hands over.
  const statusRequests: string[] = [];
  await page.route('**/api/v1/store/dashboard', (route) => json(route, dashboard()));
  await page.route(
    (url) => url.pathname === '/api/v1/store/orders',
    (route) => {
      const status = new URL(route.request().url()).searchParams.get('status') ?? '';
      statusRequests.push(status);
      const items = status ? state.orders.filter((o) => o.status === status) : state.orders;
      return json(route, { items, total: items.length, page: 1, pageSize: 25 });
    }
  );
  expect(counts()).toEqual({ awaiting_payment: 6, submitted: 1, ready_for_pickup: 2 });
  await page.goto(ADMIN_PATH);

  const main = page.getByRole('main');
  const workflow = main.locator('section').filter({ has: page.getByRole('heading', { name: 'Order workflow' }) });
  const ready = workflow.getByRole('button', { name: /^Ready for pickup\s*2$/ });
  await ready.waitFor();
  await settle(page);

  const list = main.locator('ul').filter({ has: page.getByRole('button', { name: /^Manage ORD-/ }) });
  const row = (number: string) => list.locator('li').filter({ hasText: number });

  await recordShots(page, '13-store-08-workflow-counts', async (shot) => {
    await shot('overview', async () => {
      await centre(page, workflow);
      await expect(workflow.getByRole('button', { name: /^Awaiting payment\s*6$/ })).toBeVisible();
    });
    await shot('open', async () => {
      await tap(page, ready);
      await expect(main.locator('#order-status-filter')).toHaveValue('ready_for_pickup');
      await expect.poll(() => statusRequests.at(-1)).toBe('ready_for_pickup');
      await row('ORD-2027-0046').waitFor();
      await settle(page);
    });
    await shot('same', async () => {
      await expect(list.locator('> li')).toHaveCount(2);
      await centre(page, list);
    });
    await shot('money', async () => {
      const riley = row('ORD-2027-0046');
      await expect(riley.getByText('Unpaid', { exact: true })).toBeVisible();
      await centre(page, riley);
    });
  });
});
