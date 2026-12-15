import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { NOW, mockStore, state } from '../../guides/13-store-05-orders/orders';

/**
 * Short 13g — "Your Department's Rule on Unpaid Orders" (The Department
 * Store, Chapter 6).
 *
 * On a phone, as the quartermaster: Store Settings, "What happens to an
 * unpaid order?", the three choices, and "Payment required before pickup"
 * picked and saved (asserted). The mocks are Chapter 6's. The browser clock
 * is fixed at 7:30 PM on Thursday, September 16, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13g-unpaid-rule', async ({ page }) => {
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
  const policy = (name: string) => main.getByRole('radio', { name: new RegExp(`^${name}`) });

  await recordShots(page, '13g-unpaid-rule', async (shot) => {
    await shot('hook', async () => {
      await centre(page, row('ORD-2027-0046'));
    });
    await shot('rule', async () => {
      await tap(page, main.getByRole('tab', { name: /Store Settings/ }));
      await centre(page, main.getByText('What happens to an unpaid order?', { exact: true }));
    });
    await shot('none', async () => {
      await centre(page, policy('No payment gate'));
    });
    await shot('pickup', async () => {
      await centre(page, policy('Payment required before pickup'));
      await tap(page, policy('Payment required before pickup'));
      await expect(policy('Payment required before pickup')).toBeChecked();
    });
    await shot('vendor', async () => {
      await centre(page, policy('Payment required before the vendor order'));
    });
    await shot('anytime', async () => {
      const save = main.getByRole('button', { name: 'Save settings' });
      await centre(page, save);
      await tap(page, save);
      await page.getByText('Store settings saved').waitFor();
    });
  });

  expect(state.settingsSaves).toHaveLength(1);
  expect(state.settingsSaves[0]).toMatchObject({ paymentPolicy: 'before_pickup' });
});
