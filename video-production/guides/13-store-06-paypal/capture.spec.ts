import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { ADMIN_PATH, PERMISSIONS, emptyDashboard, settings } from '../13-store-01-setup/store';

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
 * callback URL is the local test server's, and every name and number is
 * invented. The browser clock is fixed at 7:30 PM on Thursday, September 16,
 * 2027.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(new Date('2027-09-17T00:00:00Z'), 19, 30);
const INTEGRATION_ID = 'int-paypal';
const CLIENT_ID = 'DEMO-CLIENT-0000-EXAMPLE';
const CLIENT_SECRET = 'DEMO-SECRET-0000-EXAMPLE';
const WEBHOOK_ID = '0DEMO000WEBHOOK0X';

const paypal = (extra: Record<string, unknown> = {}) => ({
  id: INTEGRATION_ID,
  organization_id: 'org-1',
  integration_type: 'paypal',
  name: 'PayPal',
  description:
    "Reconcile store payments automatically. Connect the department's own PayPal Business account and PayPal will tell Logbook what it received; captures whose reference carries a store order number settle that order without anyone marking it paid by hand. No payment is ever taken on this site.",
  category: 'Payments',
  status: 'available',
  config: {} as Record<string, unknown>,
  enabled: false,
  created_at: '2027-01-04T15:00:00Z',
  updated_at: '2027-01-04T15:00:00Z',
  ...extra,
});

const payment = (id: string, amount: string, payer: string, status: string, extra: Record<string, unknown> = {}) => ({
  id,
  provider: 'paypal',
  externalId: `DEMO-TXN-${id.toUpperCase()}`,
  amount,
  currency: 'USD',
  status,
  payerName: payer,
  payerEmail: null,
  reference: null as string | null,
  note: null as string | null,
  matchedOrderId: null as string | null,
  matchedOrderNumber: null as string | null,
  matchedOrderMember: null as string | null,
  matchedOrderBalance: null as string | null,
  receivedAt: '2027-09-16T22:15:00Z',
  resolvedAt: null as string | null,
  ...extra,
});

const AUTO = payment('pe1', '56.18', 'Alex Tester', 'applied', {
  reference: 'ORD-2027-0042',
  matchedOrderId: 'o42',
  matchedOrderNumber: 'ORD-2027-0042',
  matchedOrderMember: 'Alex Tester',
  matchedOrderBalance: '0.00',
  receivedAt: '2027-09-16T18:02:00Z',
  resolvedAt: '2027-09-16T18:02:00Z',
});
const SHORT = payment('pe2', '40.00', 'Casey Morgan', 'matched', {
  reference: 'ORD-2027-0043',
  note: 'The amount does not equal the balance, so it was not applied.',
  matchedOrderId: 'o43',
  matchedOrderNumber: 'ORD-2027-0043',
  matchedOrderMember: 'Casey Morgan',
  matchedOrderBalance: '42.40',
  receivedAt: '2027-09-16T20:40:00Z',
});
const DUES = payment('pe3', '25.00', 'Jamie Ortiz', 'unmatched', {
  reference: 'Association dues',
  note: 'No order number in the reference.',
  receivedAt: '2027-09-16T21:05:00Z',
});
const UNSURE = payment('pe4', '42.40', 'Riley Chen', 'ambiguous', {
  reference: 'hoodie',
  note: 'Two open orders owe this amount.',
});

const state = {
  integration: paypal(),
  connected: null as null | Record<string, unknown>,
  updated: null as null | Record<string, unknown>,
  tests: 0,
  payments: [AUTO, SHORT, DUES, UNSURE],
  applied: null as null | Record<string, unknown>,
  dismissed: null as null | Record<string, unknown>,
};

const body = (route: Route) => route.request().postDataJSON() as Record<string, unknown>;
const eventId = (route: Route) => new URL(route.request().url()).pathname.split('/')[5] ?? '';
const resolve = (id: string, status: string) => {
  state.payments = state.payments.map((p) => (p.id === id ? { ...p, status, resolvedAt: '2027-09-17T00:30:00Z' } : p));
  return state.payments.find((p) => p.id === id);
};

async function mockIntegrations(page: Page) {
  await page.route('**/api/v1/integrations', (route) => json(route, [state.integration]));
  await page.route(`**/api/v1/integrations/${INTEGRATION_ID}`, (route) => {
    if (route.request().method() !== 'PATCH') return json(route, state.integration);
    state.updated = body(route);
    const config = { ...state.integration.config, ...(state.updated.config as Record<string, unknown>) };
    state.integration = { ...state.integration, config };
    return json(route, state.integration);
  });
  await page.route(`**/api/v1/integrations/${INTEGRATION_ID}/connect`, (route) => {
    state.connected = body(route);
    const sent = state.connected.config as Record<string, unknown>;
    state.integration = paypal({
      status: 'connected',
      enabled: true,
      config: { environment: sent.environment, auto_apply_payments: sent.auto_apply_payments },
      health: 'ok',
    });
    return json(route, state.integration);
  });
  await page.route(`**/api/v1/integrations/${INTEGRATION_ID}/test-connection`, (route) => {
    state.tests += 1;
    const webhook = state.integration.config.webhook_id;
    return json(route, {
      success: true,
      message: webhook
        ? 'Connected to PayPal (sandbox).'
        : 'Connected to PayPal (sandbox). No webhook ID is set yet, so incoming payments cannot be verified or matched. Add the webhook in the PayPal dashboard and paste its ID here.',
    });
  });
}

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/dashboard', (route) => json(route, { ...emptyDashboard, isEnabled: true }));
  await page.route('**/api/v1/store/settings', (route) =>
    json(route, settings({ isEnabled: true, acceptedPaymentMethods: ['cash', 'paypal'], paypalUseConnected: true }))
  );
  await page.route('**/api/v1/store/payments**', (route) => {
    const all = new URL(route.request().url()).searchParams.get('unresolved_only') === 'false';
    const open = state.payments.filter((p) => !['applied', 'ignored', 'duplicate'].includes(p.status));
    return json(route, { items: all ? state.payments : open, unresolvedCount: open.length });
  });
  await page.route('**/api/v1/store/payments/*/apply', (route) => {
    state.applied = { id: eventId(route), ...body(route) };
    return json(route, resolve(eventId(route), 'applied'));
  });
  await page.route('**/api/v1/store/payments/*/ignore', (route) => {
    state.dismissed = { id: eventId(route), ...body(route) };
    return json(route, resolve(eventId(route), 'ignored'));
  });
}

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
    },
  });
  expect(state.updated?.config).toMatchObject({ webhook_id: WEBHOOK_ID, auto_apply_payments: true });
  expect(state.tests).toBe(2);
  expect(state.applied).toEqual({ id: SHORT.id });
  expect(state.dismissed).toEqual({ id: DUES.id });
});
