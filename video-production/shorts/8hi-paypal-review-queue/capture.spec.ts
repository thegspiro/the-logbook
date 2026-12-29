import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { ADMIN_PATH, PERMISSIONS, emptyDashboard, settings } from '../../guides/13-store-01-setup/store';

/**
 * Short 8HI — "Working the Review Queue", on a phone, as the quartermaster.
 *
 * The store console's Payments tab holds three PayPal payments the matcher
 * could not settle on its own, one of each unresolved outcome
 * (StorePaymentsTab's STATUS_LABELS): a payment matched to its order while
 * automatic settlement is off ("Matched — not applied"), a donation with no
 * order number in its reference ("No order found"), and a second payment on
 * an order already paid in cash ("Needs a decision"). Each note is the text
 * record_external_payment writes for that outcome. The matched one is
 * applied, and the request is asserted to carry no order (an empty body), so
 * the backend settles the order the matcher already found. The donation is
 * dismissed, asserted the same way. Show resolved then shows the applied
 * payment with no buttons left on it.
 *
 * Not filmed: typing an order into an unmatched payment's box. That box
 * sends what is typed as the order's internal id (apply_payment_event looks
 * it up with get_order, by id), and no screen shows an order's id, only its
 * number, so an officer typing the number would be told "Order not found".
 * See the production note under SHORT 8HI.
 *
 * Every payer, reference and transaction id is invented. The browser's clock
 * is fixed at 7:30 PM on the render day.
 */

type Payment = Record<string, unknown> & { id: string; status: string };

function payments(year: number, at: (hour: number, minute: number) => string): Payment[] {
  const base = (id: string, amount: string, payer: string, status: string, extra: Record<string, unknown>) => ({
    id,
    provider: 'paypal',
    externalId: `DEMO-TXN-0000-${id.toUpperCase()}`,
    amount,
    currency: 'USD',
    status,
    payerName: payer,
    payerEmail: null,
    reference: null,
    note: null,
    matchedOrderId: null,
    matchedOrderNumber: null,
    matchedOrderMember: null,
    matchedOrderBalance: null,
    resolvedAt: null,
    ...extra,
  });
  return [
    base('pq1', '42.40', 'Taylor Brookfield', 'matched', {
      reference: `ORD-${year}-0051`,
      note: 'Automatic application is turned off for this integration.',
      matchedOrderId: 'order-0051',
      matchedOrderNumber: `ORD-${year}-0051`,
      matchedOrderMember: 'Taylor Brookfield',
      matchedOrderBalance: '42.40',
      receivedAt: at(18, 40),
    }),
    base('pq2', '50.00', 'Dana Whitcombe', 'unmatched', {
      reference: 'Pancake breakfast donation',
      note: 'No order number found in the payment reference.',
      receivedAt: at(17, 15),
    }),
    base('pq3', '38.00', 'Jordan Pikeley', 'ambiguous', {
      reference: `ORD-${year}-0048`,
      note: `Order ORD-${year}-0048 already has no balance due.`,
      matchedOrderId: 'order-0048',
      matchedOrderNumber: `ORD-${year}-0048`,
      matchedOrderMember: 'Jordan Pikeley',
      matchedOrderBalance: '0.00',
      receivedAt: at(14, 5),
    }),
  ];
}

const RESOLVED = ['applied', 'ignored', 'duplicate'];

const state = {
  payments: [] as Payment[],
  applied: [] as { id: string; body: unknown }[],
  dismissed: [] as { id: string; body: unknown }[],
  unmocked: new Set<string>(),
};

const eventId = (route: Route) => new URL(route.request().url()).pathname.split('/')[5] ?? '';

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page, resolvedAt: string) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'training', 'inventory', 'storefront', 'members', 'notifications'],
      module_settings: { storefront: true, inventory: true },
    })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) =>
    json(route, [{ integration_type: 'paypal', status: 'connected', enabled: true }])
  );
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/store/dashboard', (route) => json(route, { ...emptyDashboard, isEnabled: true }));
  await page.route('**/api/v1/store/settings', (route) =>
    json(route, settings({ isEnabled: true, acceptedPaymentMethods: ['cash', 'paypal'], paypalUseConnected: true }))
  );
  await page.route('**/api/v1/store/payments**', (route) => {
    const all = new URL(route.request().url()).searchParams.get('unresolved_only') === 'false';
    const open = state.payments.filter((p) => !RESOLVED.includes(p.status));
    return json(route, { items: all ? state.payments : open, unresolvedCount: open.length });
  });
  const resolve = (id: string, change: Record<string, unknown>) => {
    state.payments = state.payments.map((p) => (p.id === id ? { ...p, ...change, resolvedAt } : p));
    return state.payments.find((p) => p.id === id);
  };
  await page.route('**/api/v1/store/payments/*/apply', (route) => {
    const id = eventId(route);
    state.applied.push({ id, body: route.request().postDataJSON() });
    const p = state.payments.find((x) => x.id === id);
    // What apply_payment_event writes on the event, and the balance the
    // response then reads off the settled order.
    return json(
      route,
      resolve(id, {
        status: 'applied',
        note: `Applied to order ${String(p?.matchedOrderNumber)}.`,
        matchedOrderBalance: '0.00',
      })
    );
  });
  await page.route('**/api/v1/store/payments/*/ignore', (route) => {
    const id = eventId(route);
    state.dismissed.push({ id, body: route.request().postDataJSON() });
    return json(route, resolve(id, { status: 'ignored' }));
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8hi-paypal-review-queue', async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // signIn's catch-all answers anything not mocked with an empty object.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const today = zoneDay(0);
  const at = (hour: number, minute: number) => zoned(today, hour, minute).toISOString();
  state.payments = payments(today.getUTCFullYear(), at);

  await prepare(page);
  await page.clock.setFixedTime(zoned(today, 19, 30));
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page, at(19, 30));
  await page.goto(`${ADMIN_PATH}?tab=payments`);

  const main = page.getByRole('main');
  const card = (payer: string) => main.locator('div.card').filter({ hasText: payer }).filter({ hasText: 'paypal' });
  const heading = main.getByText('Inbound payments', { exact: true });
  const count = heading.locator('xpath=following-sibling::p[1]');
  const resolved = main.getByRole('checkbox', { name: 'Show resolved' });
  const matched = card('Taylor Brookfield');
  const donation = card('Dana Whitcombe');
  const paidTwice = card('Jordan Pikeley');
  await matched.waitFor();
  await settle(page);

  await recordShots(page, '8hi-paypal-review-queue', async (shot) => {
    await shot('hook', async () => {
      await expect(count).toHaveText('3 payments need review.');
      await centre(page, heading);
      await page.waitForTimeout(800);
    });

    await shot('outcomes', async () => {
      await expect(matched.getByText('Matched — not applied', { exact: true })).toBeVisible();
      await expect(donation.getByText('No order found', { exact: true })).toBeVisible();
      await expect(paidTwice.getByText('Needs a decision', { exact: true })).toBeVisible();
      await centre(page, matched.getByText('Matched — not applied', { exact: true }));
      await page.waitForTimeout(1300);
      await centre(page, donation.getByText('No order found', { exact: true }));
      await page.waitForTimeout(1300);
      await centre(page, paidTwice.getByText('Needs a decision', { exact: true }));
      await page.waitForTimeout(900);
    });

    await shot('guess', async () => {
      await expect(paidTwice.getByText(/already has no balance due/)).toBeVisible();
      await centre(page, paidTwice);
      await page.waitForTimeout(1500);
    });

    await shot('apply', async () => {
      await expect(matched.getByText(/automatic application is turned off/i)).toBeVisible();
      await centre(page, matched);
      await page.waitForTimeout(700);
      await tap(page, matched.getByRole('button', { name: 'Apply to order' }));
      await page.getByText('Payment applied').waitFor();
      // A matched payment sends no order: the backend applies it to the one
      // the matcher found (StorePaymentsTab.handleApply sends undefined).
      expect(state.applied).toEqual([{ id: 'pq1', body: {} }]);
      await matched.waitFor({ state: 'detached' });
      await expect(count).toHaveText('2 payments need review.');
    });

    await shot('settled', async () => {
      await centre(page, heading);
      await page.waitForTimeout(1500);
    });

    await shot('dismiss', async () => {
      await centre(page, donation);
      await page.waitForTimeout(600);
      await tap(page, donation.getByRole('button', { name: 'Dismiss' }));
      await page.getByText('Payment dismissed').waitFor();
      expect(state.dismissed).toEqual([{ id: 'pq2', body: {} }]);
      await donation.waitFor({ state: 'detached' });
      await expect(count).toHaveText('1 payment needs review.');
    });

    await shot('locked', async () => {
      await tap(page, resolved);
      await matched.waitFor();
      await expect(matched.getByText('Applied', { exact: true })).toBeVisible();
      await expect(matched.getByText(`Applied to order ORD-${today.getUTCFullYear()}-0051.`)).toBeVisible();
      await expect(matched.getByRole('button')).toHaveCount(0);
      await expect(donation.getByText('Dismissed', { exact: true })).toBeVisible();
      await centre(page, matched);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.applied).toEqual([{ id: 'pq1', body: {} }]);
  expect(state.dismissed).toEqual([{ id: 'pq2', body: {} }]);
  expect([...state.unmocked]).toEqual([]);
});
