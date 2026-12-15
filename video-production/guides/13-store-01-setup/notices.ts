import type { Page } from '@playwright/test';

import { zoned } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { CASHTAG, PAYEE, VENMO, ZELLE, confirmationEmail, emptyDashboard, metricSettings, settings } from './store';

/**
 * A store already set up — live, five methods with their handles filled in,
 * every notice on — as Store Settings reads it, with the order-confirmation
 * preview and its test send. The setup guide (Chapter 2) films the store
 * being set up and keeps its own mocks; these are for the shorts cut from its
 * notices beat (13j, 13k, 13l) and 13n. The test send goes to the signed-in test
 * user's `example.com` address. Every name, handle and number is invented.
 */

export const NOW = zoned(new Date('2027-08-31T00:00:00Z'), 9, 0);

export const SENT_TO = 'e2e@example.com';

export const state = { tests: 0, previews: 0, saved: [] as Record<string, unknown>[] };

/** `extra` overrides the stored settings, e.g. a notice switched off. */
export async function mockNotices(page: Page, extra: Record<string, unknown> = {}): Promise<void> {
  let current = settings({
    isEnabled: true,
    acceptedPaymentMethods: ['cash', 'venmo', 'cash_app', 'zelle', 'check'],
    venmoHandle: VENMO,
    cashAppCashtag: CASHTAG,
    zelleHandle: ZELLE,
    checkPayableTo: PAYEE,
    ...extra,
  });
  await page.route('**/api/v1/store/dashboard', (route) => json(route, { ...emptyDashboard, isEnabled: true }));
  await page.route('**/api/v1/admin-hub/storefront/metrics', (route) => json(route, metricSettings));
  await page.route('**/api/v1/store/settings', (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.saved.push(body);
      current = { ...current, ...body };
    }
    return json(route, current);
  });
  await page.route('**/api/v1/store/settings/notifications/*/preview', (route) => {
    state.previews += 1;
    return json(route, {
      notice: 'order_confirmation',
      label: 'Order confirmation',
      setting: 'send_order_confirmation',
      audience: 'The member who ordered',
      alsoGoverns: [],
      enabled: true,
      subject: 'Order ORD-2027-0042 received',
      htmlBody: confirmationEmail,
      textBody: 'Order ORD-2027-0042 received.',
    });
  });
  await page.route('**/api/v1/store/settings/notifications/*/test', (route) => {
    state.tests += 1;
    return json(route, {
      notice: 'order_confirmation',
      label: 'Order confirmation',
      sentTo: SENT_TO,
      delivered: true,
      detail: `Test message sent to ${SENT_TO}.`,
    });
  });
}
