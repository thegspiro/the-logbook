import type { Page, Route } from '@playwright/test';

import { zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import {
  CASHTAG,
  FALL_WINDOW,
  PAYEE,
  VENMO,
  ZELLE,
  emptyDashboard,
  metricSettings,
  order,
  settings,
  type Order,
} from '../13-store-01-setup/store';

/**
 * Nine Fall Apparel orders with their two badges out of step, as the store
 * API serves them to the quartermaster, and the requests made against them,
 * recorded in `state`. Shared by Chapter 6 and the shorts cut from it (13f,
 * 13g, 13h). Every name, handle and number is invented.
 */

export const NOW = zoned(new Date('2027-09-17T00:00:00Z'), 19, 30);

export const SETTINGS = settings({
  isEnabled: true,
  acceptedPaymentMethods: ['cash', 'venmo', 'cash_app', 'zelle', 'check'],
  venmoHandle: VENMO,
  cashAppCashtag: CASHTAG,
  zelleHandle: ZELLE,
  checkPayableTo: PAYEE,
});

export const DASHBOARD = {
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
export const at = (hour: number) => `2027-09-15T${String(hour).padStart(2, '0')}:10:00Z`;

export const seed = (): Order[] => [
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

export const state = {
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

export const find = (id: string) => state.orders.find((o) => o.id === id);

/** An order with `paid` recorded against it, its badges and balance following. */
export function record(o: Order, paid: number, extra: Record<string, unknown> = {}): Order {
  const total = Number(o.total);
  const settled = paid >= total;
  const next = {
    ...o,
    // record_payment moves an order still waiting on its money to Paid once
    // the balance is cleared; one already ordered or on the shelf stays put.
    status: settled && ['submitted', 'awaiting_payment'].includes(o.status) ? 'paid' : o.status,
    amountPaid: paid.toFixed(2),
    balanceDue: Math.max(total - paid, 0).toFixed(2),
    paymentStatus: settled ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
    paidAt: settled ? '2027-09-17T00:30:00Z' : o.paidAt,
    ...extra,
  };
  state.orders = state.orders.map((candidate) => (candidate.id === o.id ? next : candidate));
  return next;
}

export const orderId = (route: Route) => new URL(route.request().url()).pathname.split('/')[5] ?? '';
export const body = (route: Route) => route.request().postDataJSON() as Record<string, unknown>;

export async function mockStore(page: Page) {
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
