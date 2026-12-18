import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { DUES, NOW, SHORT, mockIntegrations, mockStore, state } from '../../guides/13-store-06-paypal/paypal';

/**
 * Short 13e — "Let PayPal Mark Your Orders Paid" (The Department Store,
 * Chapter 7, The Matching Rule and The Review Queue).
 *
 * On a phone, as the quartermaster, on the store's Payments tab with PayPal
 * already connected: "Show resolved" brings in the payment that settled
 * itself, then a short payment matched to an order is applied by hand
 * (asserted) and a dues payment with no order is dismissed (asserted). The
 * mocks are Chapter 7's; every name and number is invented. The browser clock
 * is fixed at 7:30 PM on Thursday, September 16, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13e-paypal-marks-paid', async ({ page }) => {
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
  await mockIntegrations(page);
  await mockStore(page);
  await page.goto(`${ADMIN_PATH}?tab=payments`);
  await settle(page);

  const main = page.getByRole('main');
  const row = (payer: string) => main.locator('div.card').filter({ hasText: payer }).filter({ hasText: 'paypal' });
  await main.getByText('Inbound payments', { exact: true }).waitFor();
  await row('Casey Morgan').waitFor();
  const resolved = main.getByRole('checkbox', { name: 'Show resolved' });

  await recordShots(page, '13e-paypal-marks-paid', async (shot) => {
    await shot('hook', async () => {
      await centre(page, main.getByText('Inbound payments', { exact: true }));
    });
    await shot('rule', async () => {
      await tap(page, resolved);
      await row('Alex Tester').waitFor();
      await centre(page, row('Alex Tester'));
    });
    await shot('both', async () => {
      await page.waitForTimeout(800);
    });
    await shot('short', async () => {
      await tap(page, resolved);
      await row('Alex Tester').waitFor({ state: 'detached' });
      await centre(page, row('Casey Morgan'));
    });
    await shot('apply', async () => {
      await tap(page, row('Casey Morgan').getByRole('button', { name: 'Apply to order' }));
      await page.getByText('Payment applied').waitFor();
    });
    await shot('dues', async () => {
      await centre(page, row('Jamie Ortiz'));
      await tap(page, row('Jamie Ortiz').getByRole('button', { name: 'Dismiss' }));
      await page.getByText('Payment dismissed').waitFor();
    });
    await shot('nothing', async () => {
      await tap(page, resolved);
      await row('Jamie Ortiz').waitFor();
      await centre(page, row('Jamie Ortiz'));
    });
  });

  expect(state.applied).toEqual({ id: SHORT.id });
  expect(state.dismissed).toEqual({ id: DUES.id });
});
