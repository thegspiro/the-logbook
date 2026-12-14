import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  ADMIN_PATH,
  CASHTAG,
  FALL_WINDOW,
  PAYEE,
  PERMISSIONS,
  VENMO,
  ZELLE,
  emptyDashboard,
  metricSettings,
  order,
  settings,
  type Order,
} from '../13-store-01-setup/store';

/**
 * The Department Store, Chapter 6 — "Working the Orders", on a landscape
 * tablet, from the quartermaster's seat.
 *
 * Nine Fall Apparel orders sit with their two badges out of step: paid but
 * not yet sent to the vendor, ready for pickup but unpaid. In Settings the
 * unpaid-order rule is switched to "Payment required before pickup" and saved
 * (asserted). Back on the orders, Casey's Venmo order is changed to Cash and
 * marked paid in full (asserted), the list is filtered to Zelle, Jordan's row
 * is marked paid in one tap (asserted), a typed payment above Morgan's balance
 * is refused with the server's wording and then recorded at the balance
 * (both asserted), half of Taylor's order is refunded behind a confirmation
 * (asserted), Alex's reported Cash App payment is marked not received
 * (asserted), and two batches go through "Mark selected paid" and "Set
 * status" (both asserted). Every name, handle and number is invented. The
 * browser clock is fixed at 7:30 PM on Thursday, September 16, 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-17T00:00:00Z'), 19, 30);

const SETTINGS = settings({
  isEnabled: true,
  acceptedPaymentMethods: ['cash', 'venmo', 'cash_app', 'zelle', 'check'],
  venmoHandle: VENMO,
  cashAppCashtag: CASHTAG,
  zelleHandle: ZELLE,
  checkPayableTo: PAYEE,
});

const DASHBOARD = {
  ...emptyDashboard,
  isEnabled: true,
  openOrderCount: 9,
  awaitingPaymentCount: 6,
  pendingVerificationCount: 1,
  readyForPickupCount: 2,
  outstandingBalance: '310.38',
  collectedThisWindow: '152.50',
  activeProductCount: 5,
};

/** Submitted on the evening of Tuesday the 14th, Eastern time. */
const at = (hour: number) => `2027-09-15T${String(hour).padStart(2, '0')}:10:00Z`;

const seed = (): Order[] => [
  order(
    'o42',
    'ORD-2027-0042',
    'Alex Tester',
    [{ product: 'Department Job Shirt', size: 'XL', name: 'GARCIA', price: '53.00' }],
    {
      paymentMethod: 'cash_app',
      paymentStatus: 'pending_verification',
      paymentReference: 'CA-7Q2K9',
      paymentReportedAt: '2027-09-14T00:40:00Z',
      submittedAt: at(0),
    }
  ),
  order('o43', 'ORD-2027-0043', 'Casey Morgan', [{ product: 'Station Hoodie', size: 'L', price: '40.00' }], {
    paymentMethod: 'venmo',
    submittedAt: at(1),
  }),
  order('o44', 'ORD-2027-0044', 'Jordan Reyes', [{ product: 'Class B Polo', size: 'M', price: '35.00' }], {
    paymentMethod: 'zelle',
    submittedAt: at(2),
  }),
  order('o45', 'ORD-2027-0045', 'Sam Patel', [{ product: 'Department Job Shirt', size: 'L', price: '45.00' }], {
    paymentMethod: 'zelle',
    status: 'submitted',
    amountPaid: '47.70',
    paidAt: '2027-09-15T01:00:00Z',
    submittedAt: at(3),
  }),
  order('o46', 'ORD-2027-0046', 'Riley Chen', [{ product: 'Station Hoodie', size: 'M', price: '40.00' }], {
    paymentMethod: 'venmo',
    status: 'ready_for_pickup',
    submittedAt: at(13),
  }),
  order(
    'o47',
    'ORD-2027-0047',
    'Taylor Brooks',
    [{ product: 'Station Hoodie', size: 'XL', price: '40.00', quantity: 2 }],
    {
      paymentMethod: 'cash',
      status: 'ready_for_pickup',
      amountPaid: '84.80',
      paidAt: '2027-09-14T23:00:00Z',
      submittedAt: at(14),
    }
  ),
  order('o48', 'ORD-2027-0048', 'Morgan Lee', [{ product: 'Uniform Pants', size: '34 x 32', price: '55.00' }], {
    paymentMethod: 'venmo',
    amountPaid: '20.00',
    submittedAt: at(15),
  }),
  order('o49', 'ORD-2027-0049', 'Drew Kim', [{ product: 'Challenge Coin', price: '15.00', quantity: 2 }], {
    paymentMethod: 'venmo',
    submittedAt: at(16),
  }),
  order('o50', 'ORD-2027-0050', 'Pat Nguyen', [{ product: 'Department Job Shirt', size: 'S', price: '45.00' }], {
    paymentMethod: 'venmo',
    submittedAt: at(17),
  }),
];

const state = {
  orders: seed(),
  settings: SETTINGS as Record<string, unknown>,
  settingsSaves: [] as Record<string, unknown>[],
  markPaid: {} as Record<string, Record<string, unknown>>,
  payments: [] as Record<string, unknown>[],
  refund: null as null | Record<string, unknown>,
  rejected: null as null | Record<string, unknown>,
  bulkPaid: null as null | Record<string, unknown>,
  bulkStatus: null as null | Record<string, unknown>,
};

const find = (id: string) => state.orders.find((o) => o.id === id);

/** An order with `paid` recorded against it, its badges and balance following. */
function record(o: Order, paid: number, extra: Record<string, unknown> = {}): Order {
  const total = Number(o.total);
  const next = {
    ...o,
    amountPaid: paid.toFixed(2),
    balanceDue: Math.max(total - paid, 0).toFixed(2),
    paymentStatus: paid >= total ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
    paidAt: paid >= total ? '2027-09-17T00:30:00Z' : o.paidAt,
    ...extra,
  };
  state.orders = state.orders.map((candidate) => (candidate.id === o.id ? next : candidate));
  return next;
}

const orderId = (route: Route) => new URL(route.request().url()).pathname.split('/')[5] ?? '';
const body = (route: Route) => route.request().postDataJSON() as Record<string, unknown>;

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/dashboard', (route) => json(route, DASHBOARD));
  await page.route('**/api/v1/admin-hub/storefront/metrics', (route) => json(route, metricSettings));
  await page.route('**/api/v1/store/windows**', (route) => json(route, [FALL_WINDOW]));
  await page.route('**/api/v1/store/settings', (route) => {
    if (route.request().method() !== 'PUT') return json(route, state.settings);
    const saved = body(route);
    state.settingsSaves.push(saved);
    state.settings = { ...state.settings, ...saved };
    return json(route, state.settings);
  });
  await page.route(
    (url) => url.pathname === '/api/v1/store/orders',
    (route) => {
      const method = new URL(route.request().url()).searchParams.get('payment_method');
      const items = method ? state.orders.filter((o) => o.paymentMethod === method) : state.orders;
      return json(route, { items, total: items.length, page: 1, pageSize: 25 });
    }
  );
  await page.route('**/api/v1/store/orders/*', (route) => json(route, find(orderId(route))));
  await page.route('**/api/v1/store/orders/*/mark-paid', (route) => {
    const o = find(orderId(route));
    if (!o) return route.fulfill({ status: 404 });
    const sent = body(route);
    state.markPaid[o.id] = sent;
    return json(route, record(o, Number(o.total), { paymentMethod: sent.paymentMethod ?? o.paymentMethod }));
  });
  await page.route('**/api/v1/store/orders/*/payments', (route) => {
    const o = find(orderId(route));
    if (!o) return route.fulfill({ status: 404 });
    const sent = body(route);
    state.payments.push(sent);
    const owed = Number(o.balanceDue);
    if (Number(sent.amount) > owed) {
      return json(
        route,
        {
          detail: `That is more than the ${o.balanceDue} still owed on this order. Record ${o.balanceDue}, and return the rest to the member.`,
        },
        400
      );
    }
    return json(route, record(o, Number(o.amountPaid) + Number(sent.amount)));
  });
  await page.route('**/api/v1/store/orders/*/refund', (route) => {
    const o = find(orderId(route));
    if (!o) return route.fulfill({ status: 404 });
    state.refund = body(route);
    const left = Number(o.amountPaid) - Number(state.refund.amount);
    return json(route, record(o, left, { balanceDue: '0.00', paymentStatus: 'refunded' }));
  });
  await page.route('**/api/v1/store/orders/*/reject-payment-report', (route) => {
    const o = find(orderId(route));
    if (!o) return route.fulfill({ status: 404 });
    state.rejected = body(route);
    return json(route, record(o, 0, { paymentReference: null, paymentReportedAt: null }));
  });
  await page.route('**/api/v1/store/orders/bulk-payment', (route) => {
    state.bulkPaid = body(route);
    const ids = state.bulkPaid.orderIds as string[];
    for (const id of ids) {
      const o = find(id);
      if (o) record(o, Number(o.total));
    }
    return json(route, { updated: ids.length, skipped: 0 });
  });
  await page.route('**/api/v1/store/orders/bulk-status', (route) => {
    state.bulkStatus = body(route);
    const ids = state.bulkStatus.orderIds as string[];
    const status = state.bulkStatus.status as string;
    state.orders = state.orders.map((o) => (ids.includes(o.id) ? { ...o, status } : o));
    return json(route, { updated: ids.length, skipped: 0 });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-05-orders', async ({ page }) => {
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
  await page.goto(`${ADMIN_PATH}?tab=orders`);
  await settle(page);

  const main = page.getByRole('main');
  const list = main.locator('ul').filter({ has: page.getByRole('button', { name: /^Manage ORD-/ }) });
  const row = (number: string) => list.locator('li').filter({ hasText: number });
  await row('ORD-2027-0050').waitFor();
  const detail = (number: string) => page.getByRole('dialog', { name: `Order ${number}` });
  const manage = async (number: string) => {
    await tap(page, row(number).getByRole('button', { name: `Manage ${number}` }));
    await detail(number).locator('#payment-amount').or(detail(number).locator('#refund-amount')).first().waitFor();
  };
  const close = async (number: string) => {
    await tap(page, detail(number).getByRole('button', { name: 'Close', exact: true }));
    await detail(number).waitFor({ state: 'hidden' });
  };
  const methodFilter = main.locator('#order-method-filter');

  await recordShots(page, '13-store-05-orders', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
    });
    await shot('two', async () => {
      await centre(page, row('ORD-2027-0045'));
    });
    await shot('apart', async () => {
      await centre(page, row('ORD-2027-0046'));
    });

    const policy = (name: string) => main.getByRole('radio', { name: new RegExp(`^${name}`) });
    await shot('rule', async () => {
      await tap(page, main.getByRole('tab', { name: /Store Settings/ }));
      await centre(page, main.getByText('What happens to an unpaid order?', { exact: true }));
    });
    await shot('none', async () => {
      await centre(page, policy('No payment gate'));
    });
    await shot('pickup', async () => {
      await tap(page, policy('Payment required before pickup'));
      await expect(policy('Payment required before pickup')).toBeChecked();
    });
    await shot('vendor', async () => {
      await centre(page, policy('Payment required before the vendor order'));
    });
    await shot('compare', async () => {
      await page.waitForTimeout(800);
    });
    await shot('anytime', async () => {
      await tap(page, main.getByRole('button', { name: 'Save settings' }));
      await page.getByText('Store settings saved').waitFor();
    });

    await shot('paidby', async () => {
      await tap(page, main.getByRole('tab', { name: /Orders & Payments/ }));
      await row('ORD-2027-0043').waitFor();
      await manage('ORD-2027-0043');
      const casey = detail('ORD-2027-0043');
      await centre(page, casey.locator('#payment-method'));
      await choose(page, casey.locator('#payment-method'), 'cash');
    });
    await shot('treasurer', async () => {
      await tap(page, detail('ORD-2027-0043').getByRole('button', { name: /^Mark paid in full/ }));
      await page.getByText('Marked paid in full').waitFor();
      await close('ORD-2027-0043');
    });
    await shot('filter', async () => {
      await choose(page, methodFilter, 'zelle');
      await row('ORD-2027-0050').waitFor({ state: 'detached' });
      await row('ORD-2027-0044').waitFor();
    });
    await shot('markpaid', async () => {
      await tap(page, row('ORD-2027-0044').getByRole('button', { name: 'Mark ORD-2027-0044 paid' }));
      await page.getByText('ORD-2027-0044 marked paid').waitFor();
    });
    await shot('balance', async () => {
      await choose(page, methodFilter, '');
      await row('ORD-2027-0048').waitFor();
      await centre(page, row('ORD-2027-0048'));
    });

    const morgan = detail('ORD-2027-0048');
    await shot('partial', async () => {
      await manage('ORD-2027-0048');
      await centre(page, morgan.locator('#payment-amount'));
      await morgan.locator('#payment-amount').fill('');
      await morgan.locator('#payment-amount').pressSequentially('50', { delay: 120 });
    });
    await shot('refused', async () => {
      await tap(page, morgan.getByRole('button', { name: 'Record payment' }));
      await morgan.getByText('still owed on this order', { exact: false }).first().waitFor();
    });
    await shot('owed', async () => {
      await morgan.locator('#payment-amount').fill('');
      await morgan.locator('#payment-amount').pressSequentially('38.30', { delay: 120 });
      await tap(page, morgan.getByRole('button', { name: 'Record payment' }));
      await page.getByText('Payment recorded').waitFor();
    });
    await shot('waive', async () => {
      await close('ORD-2027-0048');
    });

    const taylor = detail('ORD-2027-0047');
    await shot('refund', async () => {
      await manage('ORD-2027-0047');
      await centre(page, taylor.locator('#refund-amount'));
      await taylor.locator('#refund-amount').fill('');
      await taylor.locator('#refund-amount').pressSequentially('42.40', { delay: 120 });
      await taylor.locator('#refund-reason').pressSequentially('One hoodie returned unworn', { delay: 40 });
    });
    const ask = page.getByRole('dialog', { name: 'Refund $42.40 to Taylor Brooks?' });
    await shot('asks', async () => {
      await tap(page, taylor.getByRole('button', { name: 'Record refund' }));
      await ask.waitFor();
    });
    await shot('wayin', async () => {
      await tap(page, ask.getByRole('button', { name: 'Refund $42.40' }));
      await page.getByText('Refund recorded').waitFor();
      await close('ORD-2027-0047');
    });

    const alex = detail('ORD-2027-0042');
    const notReceived = page.getByRole('dialog', { name: 'Mark this payment as not received?' });
    await shot('reported', async () => {
      await manage('ORD-2027-0042');
      await centre(page, alex.getByText('The member reported paying', { exact: false }));
    });
    await shot('notreceived', async () => {
      await tap(page, alex.getByRole('button', { name: 'Not received' }));
      await notReceived.waitFor();
    });
    await shot('owing', async () => {
      await tap(page, notReceived.getByRole('button', { name: 'Not received' }));
      await page.getByText('Payment marked as not received').waitFor();
      await close('ORD-2027-0042');
    });

    const select = (number: string) => tap(page, row(number).getByRole('checkbox', { name: `Select order ${number}` }));
    await shot('bulk', async () => {
      await select('ORD-2027-0046');
      await select('ORD-2027-0049');
      await select('ORD-2027-0050');
      await centre(page, main.getByRole('button', { name: 'Mark selected paid' }));
    });
    await shot('bulkpaid', async () => {
      await tap(page, main.getByRole('button', { name: 'Mark selected paid' }));
      await page.getByText('3 orders marked paid').waitFor();
    });
    await shot('ready', async () => {
      await select('ORD-2027-0044');
      await select('ORD-2027-0045');
      await select('ORD-2027-0049');
      await select('ORD-2027-0050');
      await expect(main.locator('#bulk-status')).toHaveValue('ready_for_pickup');
      await tap(page, main.getByRole('button', { name: 'Set status' }));
      await page.getByText('4 orders updated').waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.settingsSaves).toHaveLength(1);
  expect(state.settingsSaves[0]).toMatchObject({ paymentPolicy: 'before_pickup' });
  expect(state.markPaid.o43).toMatchObject({ paymentMethod: 'cash', notifyMember: true });
  expect(state.markPaid.o44).toMatchObject({ paymentMethod: 'zelle', notifyMember: true });
  expect(state.payments).toEqual([
    expect.objectContaining({ amount: 50, markPaid: true }),
    expect.objectContaining({ amount: 38.3, markPaid: true }),
  ]);
  expect(state.refund).toMatchObject({ amount: 42.4, reason: 'One hoodie returned unworn', notifyMember: true });
  expect(state.rejected).toEqual({ notifyMember: true });
  expect(state.bulkPaid).toMatchObject({ orderIds: ['o46', 'o49', 'o50'], notifyMembers: true });
  expect(state.bulkStatus).toMatchObject({
    orderIds: ['o44', 'o45', 'o49', 'o50'],
    status: 'ready_for_pickup',
    notifyMembers: true,
  });
});
