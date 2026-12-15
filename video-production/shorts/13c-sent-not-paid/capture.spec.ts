import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import {
  ADMIN_PATH,
  FALL_WINDOW,
  PERMISSIONS,
  emptyDashboard,
  metricSettings,
  order,
  product,
  settings,
  storefront,
  variant,
  type Order,
} from '../../guides/13-store-01-setup/store';

/**
 * Short 13c — "'I've Sent Payment' Doesn't Mean Paid" (The Department Store,
 * Chapter 5, "I've sent payment").
 *
 * On a phone. The member reports a Cash App payment on ORD-2027-0042 with a
 * reference (asserted); the badge reads "Reported — needs verification".
 * Then the quartermaster's orders list: the order's detail carries the
 * reference and the warning to check the department account, Not received is
 * shown but not pressed, and Mark paid in full is (asserted). Every name,
 * handle and number is invented. The browser clock is fixed at 7:30 PM on
 * Monday, September 13, 2027.
 */

const NOW = zoned(new Date('2027-09-14T00:00:00Z'), 19, 30);

const SHIRT = product('prd-shirt', 'Department Job Shirt', '45.00', {
  requiresVariant: true,
  variants: ['S', 'M', 'L', 'XL'].map((label, i) => variant('prd-shirt', label, i)),
});

const ORDER_ID = 'ord-42';
const NUMBER = 'ORD-2027-0042';
const base = (extra: Record<string, unknown> = {}) =>
  order(ORDER_ID, NUMBER, 'Alex Tester', [{ product: SHIRT.name, size: 'XL', name: 'GARCIA', price: '53.00' }], {
    paymentMethod: 'cash_app',
    ...extra,
  });

const state = {
  order: base() as Order,
  report: null as null | Record<string, unknown>,
  markPaid: null as null | Record<string, unknown>,
};

async function mockStore(page: Page) {
  await page.route('**/api/v1/store/storefront**', (route) => json(route, storefront([SHIRT])));
  await page.route('**/api/v1/store/dashboard', (route) =>
    json(route, {
      ...emptyDashboard,
      isEnabled: true,
      openOrderCount: 1,
      awaitingPaymentCount: state.order.paymentStatus === 'paid' ? 0 : 1,
      pendingVerificationCount: state.order.paymentStatus === 'pending_verification' ? 1 : 0,
    })
  );
  await page.route('**/api/v1/admin-hub/storefront/metrics', (route) => json(route, metricSettings));
  await page.route('**/api/v1/store/windows**', (route) => json(route, [FALL_WINDOW]));
  await page.route('**/api/v1/store/settings', (route) => json(route, settings()));
  await page.route(
    (url) => url.pathname === '/api/v1/store/orders',
    (route) => json(route, { items: [state.order], total: 1, page: 1, pageSize: 25 })
  );
  // Registered before the member's routes below, which Playwright then tries first.
  await page.route('**/api/v1/store/orders/*', (route) => json(route, state.order));
  await page.route('**/api/v1/store/orders/*/mark-paid', (route) => {
    state.markPaid = route.request().postDataJSON() as Record<string, unknown>;
    state.order = base({
      amountPaid: state.order.total,
      balanceDue: '0.00',
      // Settling the balance also moves an awaiting-payment order to Paid.
      status: 'paid',
      paymentStatus: 'paid',
      paidAt: '2027-09-14T01:10:00Z',
      paymentReference: 'CA-7Q2K9',
    });
    return json(route, state.order);
  });
  await page.route('**/api/v1/store/orders/mine', (route) => json(route, [state.order]));
  await page.route(`**/api/v1/store/orders/mine/${ORDER_ID}/report-payment`, (route) => {
    state.report = route.request().postDataJSON() as Record<string, unknown>;
    state.order = base({
      paymentMethod: state.report.paymentMethod,
      paymentStatus: 'pending_verification',
      paymentReference: state.report.reference,
      paymentReportedAt: '2027-09-14T00:40:00Z',
    });
    return json(route, state.order);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13c-sent-not-paid', async ({ page }) => {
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
  const report = page.getByRole('dialog', { name: 'Report a payment' });
  const detail = page.getByRole('dialog', { name: `Order ${NUMBER}` });

  await recordShots(page, '13c-sent-not-paid', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card.getByRole('heading', { name: NUMBER }));
    });
    await shot('report', async () => {
      await tap(page, card.getByRole('button', { name: "I've sent payment" }));
      await report.locator('#report-reference').waitFor();
      await expect(report.locator('#report-method')).toHaveValue('cash_app');
      await report.locator('#report-reference').pressSequentially('CA-7Q2K9', { delay: 80 });
    });
    await shot('badge', async () => {
      await tap(page, report.getByRole('button', { name: 'Report payment' }));
      await page.getByText('Thanks — the quartermaster will confirm it.').waitFor();
      const badge = card.getByText('Reported — needs verification', { exact: true });
      await badge.waitFor();
      await centre(page, badge);
    });
    const manage = main.getByRole('button', { name: `Manage ${NUMBER}` });
    await shot(
      'claim',
      async () => {
        await page.waitForTimeout(800);
      },
      async () => {
        await page.goto(`${ADMIN_PATH}?tab=orders`);
        await settle(page);
        await manage.waitFor();
      }
    );
    await shot('queue', async () => {
      await tap(page, manage);
      const note = detail.getByText('The member reported paying', { exact: false });
      await note.waitFor();
      await centre(page, note);
    });
    await shot('confirm', async () => {
      await centre(page, detail.getByRole('button', { name: 'Not received' }));
      await page.waitForTimeout(600);
      const markPaid = detail.getByRole('button', { name: /^Mark paid in full/ });
      await centre(page, markPaid);
      await tap(page, markPaid);
      await page.getByText('Marked paid in full').waitFor();
    });
    await shot('paid', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.report).toMatchObject({ paymentMethod: 'cash_app', reference: 'CA-7Q2K9' });
  expect(state.markPaid).not.toBeNull();
});
