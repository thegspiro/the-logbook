import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, decoyOrigin, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../13-store-01-setup/store';
import { CLIENT_ID, CLIENT_SECRET, DUES, NOW, SHORT, WEBHOOK_ID, mockIntegrations, mockStore, state } from './paypal';

/**
 * The Department Store, Chapter 7 — "Letting PayPal Do It For You", on a
 * landscape tablet.
 *
 * On Integrations the quartermaster connects PayPal in sandbox with a client
 * ID and secret but no webhook ID (asserted). Test reports the connection and
 * warns that payments cannot be verified without the webhook. In the settings
 * dialog the webhook ID is added beside "Settle orders automatically" and
 * saved (asserted); Test then comes back clean. On the store's Payments tab
 * a short payment matched to an order is applied by hand (asserted),
 * a dues payment with no order is dismissed (asserted), an ambiguous one is
 * left for a decision, and "Show resolved" brings back the payment that
 * settled itself. The client credentials and webhook ID are invented, the
 * callback URL is on a `.invalid` decoy origin, and every name and number is
 * invented. The browser clock is fixed at 7:30 PM on Thursday, September 16,
 * 2027.
 */

const SCREEN = { width: 1180, height: 820 };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-06-paypal', async ({ page }) => {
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
  await decoyOrigin(page);
  await prepare(page);
  await signIn(page, { permissions: [...PERMISSIONS, 'settings.manage', 'integrations.manage'] });
  await mockIntegrations(page);
  await mockStore(page);
  await page.goto('/integrations');
  await settle(page);

  const main = page.getByRole('main');
  const card = main.getByTestId('integration-card-paypal');
  await card.waitFor();
  const connect = page.getByRole('dialog', { name: 'Connect PayPal' });
  const settingsDialog = page.getByRole('dialog', { name: 'PayPal settings' });

  await recordShots(page, '13-store-06-paypal', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card);
    });
    await shot('business', async () => {
      await page.waitForTimeout(800);
    });
    await shot('connect', async () => {
      await tap(page, card.getByRole('button', { name: 'Connect PayPal' }));
      await connect.locator('#paypal-env').waitFor();
    });
    await shot('never', async () => {
      await centre(page, connect.getByText('Logbook never takes a payment', { exact: false }));
    });
    await shot('keys', async () => {
      await expect(connect.locator('#paypal-env')).toHaveValue('sandbox');
      await connect.locator('#paypal-client-id').pressSequentially(CLIENT_ID, { delay: 30 });
      await connect.locator('#paypal-client-secret').pressSequentially(CLIENT_SECRET, { delay: 30 });
    });
    await shot('callback', async () => {
      await centre(page, connect.locator('code').filter({ hasText: '/webhooks/paypal/' }));
    });
    await shot('skip', async () => {
      await tap(page, connect.getByTestId('connect-submit'));
      await page.getByText('PayPal connected').waitFor();
      await connect.waitFor({ state: 'hidden' });
    });
    await shot('test', async () => {
      await tap(page, card.getByRole('button', { name: 'Test PayPal' }));
      await page.getByText('No webhook ID is set yet', { exact: false }).waitFor();
    });
    await shot('rejected', async () => {
      await page.waitForTimeout(800);
    });
    await shot('paste', async () => {
      await tap(page, card.getByRole('button', { name: 'PayPal settings' }));
      await settingsDialog.locator('#paypal-webhook-id').waitFor();
      await centre(page, settingsDialog.locator('#paypal-webhook-id'));
      await settingsDialog.locator('#paypal-webhook-id').pressSequentially(WEBHOOK_ID, { delay: 50 });
    });
    await shot('rule', async () => {
      const auto = settingsDialog.getByRole('checkbox', { name: /Settle orders automatically/ });
      await centre(page, auto);
      await expect(auto).toBeChecked();
    });
    await shot('both', async () => {
      await page.waitForTimeout(800);
    });
    await shot('payer', async () => {
      await tap(page, settingsDialog.getByTestId('settings-submit'));
      await page.getByText('PayPal settings saved').waitFor();
      await settingsDialog.waitFor({ state: 'hidden' });
    });
    await shot('clean', async () => {
      await tap(page, card.getByRole('button', { name: 'Test PayPal' }));
      await page.getByText('Connected to PayPal (sandbox).', { exact: true }).waitFor();
    });

    const row = (payer: string) => main.locator('div.card').filter({ hasText: payer }).filter({ hasText: 'paypal' });
    await shot('queue', async () => {
      await page.goto(`${ADMIN_PATH}?tab=payments`);
      await settle(page);
      await main.getByText('Inbound payments', { exact: true }).waitFor();
      await row('Casey Morgan').waitFor();
    });
    await shot('short', async () => {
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
    await shot('decide', async () => {
      await centre(page, row('Riley Chen').getByText('Needs a decision', { exact: true }));
    });
    await shot('nothing', async () => {
      await tap(page, main.getByRole('checkbox', { name: 'Show resolved' }));
      await row('Alex Tester').waitFor();
      await centre(page, row('Alex Tester'));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.connected).toEqual({
    config: {
      environment: 'sandbox',
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      auto_apply_payments: true,
      paypal_me_url: '',
      account_email: '',
      webhook_id: '',
    },
  });
  expect(state.updated?.config).toMatchObject({ webhook_id: WEBHOOK_ID, auto_apply_payments: true });
  expect(state.tests).toBe(2);
  expect(state.applied).toEqual({ id: SHORT.id });
  expect(state.dismissed).toEqual({ id: DUES.id });
});
