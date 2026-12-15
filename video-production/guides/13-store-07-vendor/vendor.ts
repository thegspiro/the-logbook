import type { Page, Route } from '@playwright/test';

import { zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { FALL_WINDOW, emptyDashboard, order, settings, type Order } from '../13-store-01-setup/store';

/**
 * The closing night of Fall Apparel 2027, as the store API serves it: the
 * window, its tally, four orders, the CSV export, and the requests the
 * quartermaster makes, recorded in `state`. Shared by Chapter 8 and the
 * shorts cut from it (13d, 13i). The vendor and every name, number and
 * reference are invented.
 */

export const NOW = zoned(new Date('2027-09-21T00:00:00Z'), 21, 0);
export const VENDOR = 'Northfield Uniform Supply';
export const PO = 'PO-8842';

export const baseWindow = {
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

export const SHIRT = 'Department Job Shirt';
export const sized = (variantLabel: string, quantity: number, price: string) => ({
  productId: 'prd-shirt',
  productName: SHIRT,
  variantLabel,
  sku: null,
  quantity,
  lineTotal: (quantity * Number(price)).toFixed(2),
});
export const named = (name: string, variantLabel: string, quantity: number, price: string) => ({
  ...sized(variantLabel, quantity, price),
  personalizationText: name,
  // The tally serves the thread colour's name (EmbroideryThreadColor), not its hex.
  personalizationThreadColor: 'gold',
  personalizationMethod: 'embroidery',
  unitPrice: price,
});

/** Nineteen shirts, eleven names, five sizes. */
export const LINES = [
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

export const SUMMARY = {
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

export const paid = (o: Order): Order => ({ ...o, amountPaid: o.total, balanceDue: '0.00', paymentStatus: 'paid' });
export const ORDERS: Order[] = [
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

export const CSV = [
  'Order Number,Submitted,Member,Email,Item,Option,Personalization,Method,Thread Color,SKU,Quantity,Unit Price,Line Total,Order Total,Amount Paid,Balance Due,Order Status,Payment Status,Held From Vendor Order,Payment Method,Payment Reference,Fulfillment,Member Notes',
  'ORD-2027-0042,2027-09-13 20:45 EDT,Alex Tester,alex@example.org,Department Job Shirt,XL,GARCIA,embroidery,gold,,1,53.00,53.00,56.18,56.18,0.00,ordered,paid,no,venmo,,pickup,',
  'ORD-2027-0049,2027-09-15 12:10 EDT,Drew Kim,drew@example.org,Challenge Coin,,,,,,2,15.00,30.00,31.80,0.00,31.80,submitted,unpaid,yes,venmo,,pickup,',
].join('\n');

export const state = {
  window: baseWindow as Record<string, unknown>,
  closed: null as null | Record<string, unknown>,
  vendor: null as null | Record<string, unknown>,
  exports: [] as string[],
  fulfilAttempts: 0,
};

export const body = (route: Route) => route.request().postDataJSON() as Record<string, unknown>;

export async function mockStore(page: Page) {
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
