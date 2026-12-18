import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { PERMISSIONS, order, product, storefront, variant, type Order } from '../../guides/13-store-01-setup/store';

/**
 * Short 13a — "Pay Your Store Order From Your Phone" (The Department Store,
 * Chapter 5, Paying).
 *
 * On a phone, from the member's seat: My Orders with ORD-2027-0042 owing
 * $56.18 in the Fall Apparel window. Venmo is the lead button and carries the
 * order number; Cash App's line shows the number to type. The member switches
 * the order to Cash App (the request is asserted). Pay links point at an
 * `.invalid` host and are never followed. Every name, handle and number is
 * invented. The browser clock is fixed at 7:30 PM on Monday, September 13,
 * 2027.
 */

const NOW = zoned(new Date('2027-09-14T00:00:00Z'), 19, 30);

const SHIRT = product('prd-shirt', 'Department Job Shirt', '45.00', {
  requiresVariant: true,
  variants: ['S', 'M', 'L', 'XL'].map((label, i) => variant('prd-shirt', label, i)),
});

const ORDER_ID = 'ord-42';
const NUMBER = 'ORD-2027-0042';
const myOrder = (method: string) =>
  order(ORDER_ID, NUMBER, 'Alex Tester', [{ product: SHIRT.name, size: 'XL', name: 'GARCIA', price: '53.00' }], {
    paymentMethod: method,
  });

const state = { mine: myOrder('venmo') as Order, methodChange: null as null | Record<string, unknown> };

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/storefront**', (route) => json(route, storefront([SHIRT])));
  await page.route('**/api/v1/store/orders/mine', (route) => json(route, [state.mine]));
  await page.route(`**/api/v1/store/orders/mine/${ORDER_ID}/payment-method`, (route) => {
    state.methodChange = route.request().postDataJSON() as Record<string, unknown>;
    state.mine = myOrder(String(state.methodChange.paymentMethod));
    return json(route, state.mine);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13a-pay-from-phone', async ({ page }) => {
  test.setTimeout(300_000);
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
  await page.goto('/store/orders');
  await settle(page);

  const main = page.getByRole('main');
  const card = main.locator('article').filter({ hasText: NUMBER });
  await card.waitFor();

  await recordShots(page, '13a-pay-from-phone', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card.getByRole('heading', { name: NUMBER }));
    });
    await shot('owes', async () => {
      await centre(page, card.getByText('$56.18', { exact: false }).first());
    });
    await shot('venmo', async () => {
      await centre(page, card.getByRole('link', { name: /^Pay \$56\.18 with Venmo/ }));
    });
    await shot('cashapp', async () => {
      await centre(page, card.getByText('as the reference on your payment.', { exact: false }));
    });
    const change = page.getByRole('dialog', { name: 'Change payment method' });
    await shot('change', async () => {
      await tap(page, card.getByRole('button', { name: 'Change payment method' }));
      await choose(page, change.locator('#new-payment-method'), 'cash_app');
      await tap(page, change.getByRole('button', { name: 'Save' }));
      await page.getByText('Payment method updated').waitFor();
      const cashApp = card.getByRole('link', { name: /^Pay \$56\.18 with Cash App/ });
      await cashApp.waitFor();
      await centre(page, cashApp);
    });
    await shot('number', async () => {
      await centre(page, card.getByRole('heading', { name: NUMBER }));
    });
  });

  expect(state.methodChange).toEqual({ paymentMethod: 'cash_app' });
});
