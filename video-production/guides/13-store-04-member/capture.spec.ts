import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { PERMISSIONS, order, product, storefront, variant, ZELLE, type Order } from '../13-store-01-setup/store';

/**
 * The Department Store, Chapter 5 — "Ordering and Paying", on a landscape
 * tablet, from the member's seat.
 *
 * In the open Fall Apparel window the member picks an XL job shirt with
 * "GARCIA" embroidered, reviews the order, reloads the checkout to show the
 * cart survives, chooses Venmo and pickup, and submits (the order request is
 * asserted). On My Orders, ORD-2027-0042 owes $56.18: Venmo is the lead
 * button, Cash App asks for the reference to be typed, Zelle is a handle to
 * copy. The member switches to Cash App (asserted), reports the payment with
 * a reference (asserted) and the badge reads "Reported — needs verification".
 * Pay links point at an `.invalid` host and are never followed. Every name,
 * handle and number is invented. The browser clock is fixed at 7:30 PM on
 * Monday, September 13, 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-14T00:00:00Z'), 19, 30);
const PHOTO = readFileSync(join(__dirname, '..', '13-store-02-catalog', 'job-shirt.png'));
const SHIRT_IMAGE = '/api/v1/store/products/prd-shirt/image?v=1';

const SHIRT = product('prd-shirt', 'Department Job Shirt', '45.00', {
  description: 'Navy job shirt with the department patch. Your name embroidered over the pocket.',
  imageUrl: SHIRT_IMAGE,
  hasImage: true,
  maxPerMember: 2,
  requiresVariant: true,
  personalizationEnabled: true,
  personalizationLabel: 'Name for embroidery',
  personalizationMaxLength: 20,
  personalizationPrice: '8.00',
  variants: [
    variant('prd-shirt', 'S', 0),
    variant('prd-shirt', 'M', 1),
    variant('prd-shirt', 'L', 2),
    variant('prd-shirt', 'XL', 3),
    variant('prd-shirt', '2XL', 4, '3.00'),
    variant('prd-shirt', '3XL', 5, '3.00'),
  ],
});
const HOODIE = product('prd-hoodie', 'Station Hoodie', '40.00', {
  requiresVariant: true,
  variants: ['S', 'M', 'L', 'XL', '2XL'].map((label, i) => variant('prd-hoodie', label, i)),
});
const COIN = product('prd-coin', 'Challenge Coin', '15.00', { category: 'Keepsakes', isTaxable: false });

const ORDER_ID = 'ord-42';
const NUMBER = 'ORD-2027-0042';
const placedOrder = (extra: Record<string, unknown> = {}) =>
  order(ORDER_ID, NUMBER, 'Alex Tester', [{ product: SHIRT.name, size: 'XL', name: 'GARCIA', price: '53.00' }], extra);
const SPRING_ORDER = order(
  'ord-spring',
  'ORD-2027-0011',
  'Alex Tester',
  [{ product: 'Station Hoodie', size: 'L', price: '40.00' }],
  {
    windowName: 'Spring Apparel 2027',
    status: 'fulfilled',
    amountPaid: '42.40',
    paymentStatus: 'paid',
    paymentMethod: 'cash',
    submittedAt: '2027-03-04T23:10:00Z',
    paidAt: '2027-03-09T23:00:00Z',
    fulfilledAt: '2027-04-27T23:30:00Z',
  }
);

const state = {
  placed: null as null | Record<string, unknown>,
  mine: null as null | Order,
  methodChange: null as null | Record<string, unknown>,
  report: null as null | Record<string, unknown>,
};

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/storefront**', (route) => json(route, storefront([SHIRT, HOODIE, COIN])));
  await page.route('**/api/v1/store/products/*/image**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PHOTO })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/store/orders',
    (route) => {
      state.placed = route.request().postDataJSON() as Record<string, unknown>;
      state.mine = placedOrder({ paymentMethod: state.placed.paymentMethod });
      return json(route, state.mine, 201);
    }
  );
  await page.route('**/api/v1/store/orders/mine', (route) =>
    json(route, state.mine ? [state.mine, SPRING_ORDER] : [SPRING_ORDER])
  );
  await page.route(`**/api/v1/store/orders/mine/${ORDER_ID}/payment-method`, (route) => {
    state.methodChange = route.request().postDataJSON() as Record<string, unknown>;
    state.mine = placedOrder({ paymentMethod: state.methodChange.paymentMethod });
    return json(route, state.mine);
  });
  await page.route(`**/api/v1/store/orders/mine/${ORDER_ID}/report-payment`, (route) => {
    state.report = route.request().postDataJSON() as Record<string, unknown>;
    state.mine = placedOrder({
      paymentMethod: state.report.paymentMethod,
      paymentStatus: 'pending_verification',
      paymentReference: state.report.reference,
      paymentReportedAt: '2027-09-14T00:40:00Z',
    });
    return json(route, state.mine);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-04-member', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  await page.goto('/store');
  await settle(page);

  const main = page.getByRole('main');
  const shirt = main.locator('div.card').filter({ has: page.locator(`img[alt="${SHIRT.name}"]`) });
  await shirt.waitFor();
  const card = main.locator('article').filter({ hasText: NUMBER });

  await recordShots(page, '13-store-04-member', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
    });
    await shot('pick', async () => {
      await centre(page, shirt);
      await tap(page, shirt.getByRole('group', { name: 'Option' }).getByRole('button', { name: 'XL', exact: true }));
      await tap(page, shirt.getByText('Name for embroidery', { exact: true }));
      await shirt.getByRole('textbox', { name: 'Name for embroidery' }).pressSequentially('GARCIA', { delay: 80 });
    });
    await shot('add', async () => {
      await tap(page, shirt.getByRole('button', { name: /^Add to cart/ }));
      await centre(page, main.getByRole('heading', { name: 'Your cart' }));
    });
    await shot('review', async () => {
      await tap(
        page,
        main
          .getByRole('link', { name: /^Review order/ })
          .or(main.getByRole('button', { name: /^Review order/ }))
          .first()
      );
      await page.waitForURL('**/store/checkout');
      await main.getByRole('heading', { name: 'Review your order' }).waitFor();
    });
    await shot('reload', async () => {
      await page.reload();
      await settle(page);
      await main.getByText('GARCIA', { exact: false }).first().waitFor();
    });
    await shot('clears', async () => {
      await page.waitForTimeout(800);
    });
    await shot('how', async () => {
      // The radio itself is visually hidden inside its tile; the tile takes the tap.
      const venmo = main.getByRole('radio', { name: /^Venmo/ });
      const venmoTile = main.locator('label').filter({ has: page.getByRole('radio', { name: /^Venmo/ }) });
      await centre(page, venmoTile);
      await tap(page, venmoTile);
      await expect(venmo).toBeChecked();
      await expect(main.getByRole('radio', { name: /^Pick up/ })).toBeChecked();
    });
    await shot('submit', async () => {
      await tap(page, main.getByRole('button', { name: 'Submit order' }));
      await page.waitForURL('**/store/orders**');
      await card.waitFor();
    });
    await shot('number', async () => {
      await centre(page, card.getByRole('heading', { name: NUMBER }));
    });
    await shot('pay', async () => {
      await centre(page, card.getByRole('link', { name: /^Pay \$56\.18 with Venmo/ }));
    });
    await shot('cashapp', async () => {
      await centre(page, card.getByText('as the reference on your payment.', { exact: false }));
    });
    await shot('zelle', async () => {
      await tap(page, card.getByRole('button', { name: `Copy Zelle handle ${ZELLE}` }));
    });
    const change = page.getByRole('dialog', { name: 'Change payment method' });
    await shot('change', async () => {
      await tap(page, card.getByRole('button', { name: 'Change payment method' }));
      await choose(page, change.locator('#new-payment-method'), 'cash_app');
      await tap(page, change.getByRole('button', { name: 'Save' }));
      await page.getByText('Payment method updated').waitFor();
      await card.getByRole('link', { name: /^Pay \$56\.18 with Cash App/ }).waitFor();
    });
    const report = page.getByRole('dialog', { name: 'Report a payment' });
    await shot('report', async () => {
      await tap(page, card.getByRole('button', { name: "I've sent payment" }));
      await report.locator('#report-reference').waitFor();
      await expect(report.locator('#report-method')).toHaveValue('cash_app');
      await report.locator('#report-reference').pressSequentially('CA-7Q2K9', { delay: 80 });
    });
    await shot('reported', async () => {
      await tap(page, report.getByRole('button', { name: 'Report payment' }));
      await page.getByText('Thanks — the quartermaster will confirm it.').waitFor();
      const badge = card.getByText('Reported — needs verification', { exact: true });
      await badge.waitFor();
      await centre(page, badge);
    });
    await shot('claim', async () => {
      await page.waitForTimeout(800);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.placed).toMatchObject({ paymentMethod: 'venmo', fulfillmentMethod: 'pickup' });
  expect(state.placed?.items).toEqual([
    expect.objectContaining({
      productId: SHIRT.id,
      variantId: 'prd-shirt-v3',
      quantity: 1,
      personalizationText: 'GARCIA',
    }),
  ]);
  expect(state.methodChange).toEqual({ paymentMethod: 'cash_app' });
  expect(state.report).toMatchObject({ paymentMethod: 'cash_app', reference: 'CA-7Q2K9' });
});
