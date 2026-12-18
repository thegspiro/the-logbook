import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { NOW, mockStore, state } from '../../guides/13-store-05-orders/orders';

/**
 * Short 13h — "They Said Venmo and Paid Cash — Record It Right" (The
 * Department Store, Chapter 6, Record How They Actually Paid).
 *
 * On a phone, as the quartermaster: Casey's Venmo order is changed to Cash
 * and marked paid in full (asserted), then the list is filtered to Zelle.
 * The mocks are Chapter 6's. The browser clock is fixed at 7:30 PM on
 * Thursday, September 16, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13h-record-how-paid', async ({ page }) => {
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
  await page.goto(`${ADMIN_PATH}?tab=orders`);
  await settle(page);

  const main = page.getByRole('main');
  const list = main.locator('ul').filter({ has: page.getByRole('button', { name: /^Manage ORD-/ }) });
  const row = (number: string) => list.locator('li').filter({ hasText: number });
  await row('ORD-2027-0050').waitFor();
  const casey = page.getByRole('dialog', { name: 'Order ORD-2027-0043' });

  await recordShots(page, '13h-record-how-paid', async (shot) => {
    await shot('hook', async () => {
      await centre(page, row('ORD-2027-0043'));
    });
    await shot('paidby', async () => {
      await tap(page, row('ORD-2027-0043').getByRole('button', { name: 'Manage ORD-2027-0043' }));
      await casey.locator('#payment-method').waitFor();
      await centre(page, casey.locator('#payment-method'));
    });
    await shot('treasurer', async () => {
      await page.waitForTimeout(800);
    });
    await shot('markpaid', async () => {
      await choose(page, casey.locator('#payment-method'), 'cash');
      const markPaid = casey.getByRole('button', { name: /^Mark paid in full/ });
      await centre(page, markPaid);
      await tap(page, markPaid);
      await page.getByText('Marked paid in full').waitFor();
    });
    await shot('filter', async () => {
      await tap(page, casey.getByRole('button', { name: 'Close', exact: true }));
      await casey.waitFor({ state: 'hidden' });
      const filter = main.locator('#order-method-filter');
      await centre(page, filter);
      await choose(page, filter, 'zelle');
      await row('ORD-2027-0050').waitFor({ state: 'detached' });
      await row('ORD-2027-0044').waitFor();
    });
  });

  expect(state.markPaid.o43).toMatchObject({ paymentMethod: 'cash' });
});
