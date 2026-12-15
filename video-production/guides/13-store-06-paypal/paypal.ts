import type { Page, Route } from '@playwright/test';

import { zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { emptyDashboard, settings } from '../13-store-01-setup/store';

/**
 * PayPal as the Integrations page and the store's Payments tab see it, and
 * the requests made against them, recorded in `state`. Shared by Chapter 7
 * and Short 13e. The client credentials, webhook ID and every name and
 * number are invented.
 */

export const NOW = zoned(new Date('2027-09-17T00:00:00Z'), 19, 30);
export const INTEGRATION_ID = 'int-paypal';
export const CLIENT_ID = 'DEMO-CLIENT-0000-EXAMPLE';
export const CLIENT_SECRET = 'DEMO-SECRET-0000-EXAMPLE';
export const WEBHOOK_ID = '0DEMO000WEBHOOK0X';

export const paypal = (extra: Record<string, unknown> = {}) => ({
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

export const payment = (
  id: string,
  amount: string,
  payer: string,
  status: string,
  extra: Record<string, unknown> = {}
) => ({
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

export const AUTO = payment('pe1', '56.18', 'Alex Tester', 'applied', {
  reference: 'ORD-2027-0042',
  matchedOrderId: 'o42',
  matchedOrderNumber: 'ORD-2027-0042',
  matchedOrderMember: 'Alex Tester',
  matchedOrderBalance: '0.00',
  receivedAt: '2027-09-16T18:02:00Z',
  resolvedAt: '2027-09-16T18:02:00Z',
});
export const SHORT = payment('pe2', '40.00', 'Casey Morgan', 'matched', {
  reference: 'ORD-2027-0043',
  note: 'The amount does not equal the balance, so it was not applied.',
  matchedOrderId: 'o43',
  matchedOrderNumber: 'ORD-2027-0043',
  matchedOrderMember: 'Casey Morgan',
  matchedOrderBalance: '42.40',
  receivedAt: '2027-09-16T20:40:00Z',
});
export const DUES = payment('pe3', '25.00', 'Jamie Ortiz', 'unmatched', {
  reference: 'Association dues',
  note: 'No order number in the reference.',
  receivedAt: '2027-09-16T21:05:00Z',
});
export const UNSURE = payment('pe4', '42.40', 'Riley Chen', 'ambiguous', {
  reference: 'hoodie',
  note: 'Two open orders owe this amount.',
});

export const state = {
  integration: paypal(),
  connected: null as null | Record<string, unknown>,
  updated: null as null | Record<string, unknown>,
  tests: 0,
  payments: [AUTO, SHORT, DUES, UNSURE],
  applied: null as null | Record<string, unknown>,
  dismissed: null as null | Record<string, unknown>,
};

export const body = (route: Route) => route.request().postDataJSON() as Record<string, unknown>;
export const eventId = (route: Route) => new URL(route.request().url()).pathname.split('/')[5] ?? '';
export const resolve = (id: string, status: string) => {
  state.payments = state.payments.map((p) => (p.id === id ? { ...p, status, resolvedAt: '2027-09-17T00:30:00Z' } : p));
  return state.payments.find((p) => p.id === id);
};

export async function mockIntegrations(page: Page) {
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

export async function mockStore(page: Page) {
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
