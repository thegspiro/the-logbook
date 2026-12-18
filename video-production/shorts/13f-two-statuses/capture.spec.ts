import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { NOW, mockStore, state } from '../../guides/13-store-05-orders/orders';

/**
 * Short 13f — "Paid But Not Ordered — Why Two Statuses" (The Department
 * Store, Chapter 6, The Two-Status Model).
 *
 * On a phone, as the quartermaster: the Fall Apparel orders, with Sam's paid
 * shirt not yet sent to the vendor and Riley's hoodie ready for pickup and
 * unpaid. Then the unpaid-order rule in Store Settings, looked at and left
 * alone. The mocks are Chapter 6's. The browser clock is fixed at 7:30 PM on
 * Thursday, September 16, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13f-two-statuses', async ({ page }) => {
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

  await recordShots(page, '13f-two-statuses', async (shot) => {
    await shot('hook', async () => {
      await centre(page, row('ORD-2027-0045'));
    });
    await shot('two', async () => {
      await centre(page, row('ORD-2027-0045').getByText('Paid', { exact: true }));
    });
    await shot('ready', async () => {
      await centre(page, row('ORD-2027-0046'));
    });
    await shot('why', async () => {
      await page.waitForTimeout(800);
    });
    await shot('rule', async () => {
      await tap(page, main.getByRole('tab', { name: /Store Settings/ }));
      await centre(page, main.getByText('What happens to an unpaid order?', { exact: true }));
    });
  });

  expect(state.settingsSaves).toHaveLength(0);
});
