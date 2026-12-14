import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  ADMIN_PATH,
  FALL_WINDOW,
  GOLD,
  PERMISSIONS,
  emptyDashboard,
  order,
  settings,
  type Order,
} from '../13-store-01-setup/store';

/**
 * The Department Store, Chapter 8 — "Closing the Window and Calling the
 * Vendor", on a landscape tablet.
 *
 * On the last evening of Fall Apparel 2027 the quartermaster closes ordering
 * with the members' email on (asserted) and opens the Tally: fourteen orders,
 * the vendor quantities by size, the two orders held back unpaid under the
 * strictest payment rule, and the line detail of names to embroider. The
 * vendor order is recorded (asserted) and the toast names twelve advanced and
 * two held back. The orders, filtered to Unpaid, are the chase list; the CSV
 * export is downloaded (asserted). "Mark fulfilled" on the window is refused
 * while orders are still open. The vendor and every name, number and
 * reference are invented. The browser clock is fixed at 9:00 PM on Monday,
 * September 20, 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-21T00:00:00Z'), 21, 0);
const VENDOR = 'Northfield Uniform Supply';
const PO = 'PO-8842';

const baseWindow = {
  ...FALL_WINDOW,
  organizationId: 'org-1',
  status: 'open',
  autoOpen: false,
  autoClose: false,
  includeAllProducts: true,
  notifyOnOpen: true,
  vendorName: null as string | null,
  vendorReference: null as string | null,
  vendorOrderedAt: null as string | null,
  openedAt: '2027-09-07T13:00:00Z',
  closedAt: null as string | null,
  cancelledAt: null,
  notes: null,
  orderCount: 14,
  totalSales: '921.00',
  outstandingBalance: '74.20',
  offerings: [] as Record<string, unknown>[],
  createdAt: '2027-09-01T13:00:00Z',
  updatedAt: '2027-09-07T13:00:00Z',
};

const SHIRT = 'Department Job Shirt';
const sized = (variantLabel: string, quantity: number, price: string) => ({
  productId: 'prd-shirt',
  productName: SHIRT,
  variantLabel,
  sku: null,
  quantity,
  lineTotal: (quantity * Number(price)).toFixed(2),
});
const named = (name: string, variantLabel: string, quantity: number, price: string) => ({
  ...sized(variantLabel, quantity, price),
  personalizationText: name,
  personalizationThreadColor: GOLD,
  personalizationMethod: 'embroidery',
  unitPrice: price,
});

/** Nineteen shirts, eleven names, five sizes. */
const LINES = [
  named('CHEN', 'M', 1, '53.00'),
  named('KIM', 'M', 2, '53.00'),
  named('NGUYEN', 'L', 2, '53.00'),
  named('PATEL', 'L', 2, '53.00'),
  named('SMITH', 'L', 2, '53.00'),
  named('BROOKS', 'XL', 2, '53.00'),
  named('GARCIA', 'XL', 2, '53.00'),
  named('ORTIZ', 'XL', 1, '53.00'),
  named('REYES', 'XL', 2, '53.00'),
  named('LEE', '2XL', 2, '56.00'),
  named('MORGAN', '3XL', 1, '56.00'),
];

const SUMMARY = {
  windowId: FALL_WINDOW.id,
  windowName: FALL_WINDOW.name,
  status: 'closed',
  orderCount: 14,
  memberCount: 13,
  grossSales: '921.00',
  collected: '846.80',
  outstanding: '74.20',
  unpaidOrderCount: 2,
  pendingVerificationCount: 0,
  paymentPolicy: 'before_vendor_order',
  sizeTotals: [
    sized('M', 3, '53.00'),
    sized('L', 6, '53.00'),
    sized('XL', 7, '53.00'),
    sized('2XL', 2, '56.00'),
    sized('3XL', 1, '56.00'),
  ],
  heldTotals: [
    {
      productId: 'prd-hoodie',
      productName: 'Station Hoodie',
      variantLabel: 'M',
      sku: null,
      quantity: 1,
      lineTotal: '40.00',
    },
    {
      productId: 'prd-coin',
      productName: 'Challenge Coin',
      variantLabel: null,
      sku: null,
      quantity: 2,
      lineTotal: '30.00',
    },
  ],
  heldOrderCount: 2,
  tallies: LINES,
};

const paid = (o: Order): Order => ({ ...o, amountPaid: o.total, balanceDue: '0.00', paymentStatus: 'paid' });
const ORDERS: Order[] = [
  paid(order('o42', 'ORD-2027-0042', 'Alex Tester', [{ product: SHIRT, size: 'XL', name: 'GARCIA', price: '53.00' }])),
  paid(
    order('o45', 'ORD-2027-0045', 'Sam Patel', [
      { product: SHIRT, size: 'L', name: 'PATEL', price: '53.00', quantity: 2 },
    ])
  ),
  order('o49', 'ORD-2027-0049', 'Drew Kim', [{ product: 'Challenge Coin', price: '15.00', quantity: 2 }], {
    submittedAt: '2027-09-15T16:10:00Z',
  }),
  order('o51', 'ORD-2027-0051', 'Jamie Ortiz', [{ product: 'Station Hoodie', size: 'M', price: '40.00' }], {
    paymentMethod: 'zelle',
    submittedAt: '2027-09-19T23:40:00Z',
  }),
];

const CSV = [
  'Order Number,Submitted,Member,Email,Item,Option,Personalization,Method,Thread Color,SKU,Quantity,Unit Price,Line Total,Order Total,Amount Paid,Balance Due,Order Status,Payment Status,Held From Vendor Order,Payment Method,Payment Reference,Fulfillment,Member Notes',
  'ORD-2027-0042,2027-09-13 20:45 EDT,Alex Tester,alex@example.org,Department Job Shirt,XL,GARCIA,embroidery,gold,,1,53.00,53.00,56.18,56.18,0.00,ordered,paid,no,venmo,,pickup,',
  'ORD-2027-0049,2027-09-15 12:10 EDT,Drew Kim,drew@example.org,Challenge Coin,,,,,,2,15.00,30.00,31.80,0.00,31.80,submitted,unpaid,yes,venmo,,pickup,',
].join('\n');

const state = {
  window: baseWindow as Record<string, unknown>,
  closed: null as null | Record<string, unknown>,
  vendor: null as null | Record<string, unknown>,
  exports: [] as string[],
  fulfilAttempts: 0,
};

const body = (route: Route) => route.request().postDataJSON() as Record<string, unknown>;

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/dashboard', (route) => json(route, { ...emptyDashboard, isEnabled: true }));
  await page.route('**/api/v1/store/settings', (route) =>
    json(route, settings({ isEnabled: true, paymentPolicy: 'before_vendor_order' }))
  );
  await page.route('**/api/v1/store/products**', (route) => json(route, []));
  await page.route('**/api/v1/store/windows**', (route) => json(route, [state.window]));
  await page.route('**/api/v1/store/windows/*/close', (route) => {
    state.closed = body(route);
    state.window = { ...state.window, status: 'closed', closedAt: '2027-09-21T01:00:00Z' };
    return json(route, state.window);
  });
  await page.route('**/api/v1/store/windows/*/summary', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/store/windows/*/vendor-order', (route) => {
    state.vendor = body(route);
    state.window = {
      ...state.window,
      vendorName: state.vendor.vendorName,
      vendorReference: state.vendor.vendorReference,
      vendorOrderedAt: '2027-09-21T01:10:00Z',
      expectedDeliveryDate: state.vendor.expectedDeliveryDate,
    };
    return json(route, {
      window: state.window,
      advanced: 12,
      skipped: [
        { order_id: 'o49', error: 'Unpaid; held from the vendor order' },
        { order_id: 'o51', error: 'Unpaid; held from the vendor order' },
      ],
      notified: 12,
    });
  });
  await page.route('**/api/v1/store/windows/*/fulfill', (route) => {
    state.fulfilAttempts += 1;
    return json(
      route,
      {
        detail:
          '14 orders are not fulfilled or cancelled yet. Finish or cancel them before marking the window fulfilled.',
      },
      400
    );
  });
  await page.route(
    (url) => url.pathname === '/api/v1/store/orders',
    (route) => {
      const wanted = new URL(route.request().url()).searchParams.get('payment_status');
      const items = wanted ? ORDERS.filter((o) => o.paymentStatus === wanted) : ORDERS;
      return json(route, { items, total: items.length, page: 1, pageSize: 25 });
    }
  );
  await page.route('**/api/v1/store/orders/export**', (route) => {
    state.exports.push(new URL(route.request().url()).search);
    return route.fulfill({ status: 200, contentType: 'text/csv', body: CSV });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-07-vendor', async ({ page }) => {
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
  await page.goto(`${ADMIN_PATH}?tab=windows`);
  await settle(page);

  const main = page.getByRole('main');
  const card = main.locator('article').filter({ hasText: FALL_WINDOW.name });
  await card.waitFor();
  const closeDialog = page.getByRole('dialog', { name: 'Close ordering' });
  const tally = page.getByRole('dialog', { name: `Tally — ${FALL_WINDOW.name}` });
  const vendor = page.getByRole('dialog', { name: 'Record vendor order' });

  await recordShots(page, '13-store-07-vendor', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card);
    });
    await shot('close', async () => {
      await tap(page, card.getByRole('button', { name: 'Close ordering' }));
      await closeDialog.waitFor();
      await expect(closeDialog.getByRole('checkbox', { name: /Email everyone who ordered/ })).toBeChecked();
    });
    await shot('closed', async () => {
      await tap(page, closeDialog.getByRole('button', { name: 'Close ordering' }));
      await page.getByText('Ordering is closed').waitFor();
      await card.getByText('Closed', { exact: true }).waitFor();
    });
    await shot('tally', async () => {
      await tap(page, card.getByRole('button', { name: 'Tally' }));
      await tally.getByText('Order this from the vendor', { exact: true }).waitFor();
    });
    await shot('vendorlist', async () => {
      await centre(page, tally.getByText('Total units', { exact: true }));
    });
    await shot('held', async () => {
      await centre(page, tally.getByText(/^Held back — unpaid/));
    });
    await shot('chase', async () => {
      await page.waitForTimeout(800);
    });
    await shot('lines', async () => {
      await centre(page, tally.getByText('Line detail', { exact: true }));
    });
    await shot('twotables', async () => {
      await centre(page, tally.getByText('MORGAN', { exact: true }));
    });
    await shot('placed', async () => {
      await tap(page, tally.getByRole('button', { name: 'Close', exact: true }));
      await tally.waitFor({ state: 'hidden' });
      await tap(page, card.getByRole('button', { name: 'Record vendor order' }));
      await vendor.locator('#vendor-name').waitFor();
      await vendor.locator('#vendor-name').pressSequentially(VENDOR, { delay: 40 });
      await vendor.locator('#vendor-ref').pressSequentially(PO, { delay: 60 });
      await vendor.locator('#vendor-delivery').fill('2027-10-26');
    });
    await shot('three', async () => {
      await expect(vendor.getByRole('checkbox', { name: 'Email everyone who ordered' })).toBeChecked();
      await tap(page, vendor.getByRole('button', { name: 'Record vendor order' }));
      await page.getByText('12 orders marked ordered · 2 held back, unpaid').waitFor();
    });
    await shot('skipped', async () => {
      await card.getByRole('button', { name: 'Update vendor order' }).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('wanted', async () => {
      await page.waitForTimeout(800);
    });
    await shot('unpaid', async () => {
      await tap(page, main.getByRole('tab', { name: /Orders & Payments/ }));
      await main.locator('#order-payment-filter').waitFor();
      await choose(page, main.locator('#order-payment-filter'), 'unpaid');
      await main.getByText('ORD-2027-0042', { exact: false }).waitFor({ state: 'detached' });
      await main.getByText('ORD-2027-0051 — Jamie Ortiz', { exact: true }).waitFor();
    });
    await shot('export', async () => {
      await choose(page, main.locator('#order-payment-filter'), '');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        tap(page, main.getByRole('button', { name: 'Export CSV' })),
      ]);
      expect(download.suggestedFilename()).toBe('store_orders.csv');
    });
    await shot('heldcol', async () => {
      await page.waitForTimeout(800);
    });
    await shot('fulfil', async () => {
      await tap(page, main.getByRole('tab', { name: /Selling/ }));
      await card.waitFor();
      await tap(page, card.getByRole('button', { name: 'Mark fulfilled' }));
      await page.getByText('14 orders are not fulfilled or cancelled yet', { exact: false }).waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.closed).toEqual({ notifyMembers: true });
  expect(state.vendor).toEqual({
    vendorName: VENDOR,
    vendorReference: PO,
    expectedDeliveryDate: '2027-10-26',
    advanceOrders: true,
    notifyMembers: true,
  });
  expect(state.exports).toHaveLength(1);
  expect(state.fulfilAttempts).toBe(1);
});
