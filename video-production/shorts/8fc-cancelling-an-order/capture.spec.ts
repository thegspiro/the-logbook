import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { ADMIN_PATH, PERMISSIONS, order, type Order } from '../../guides/13-store-01-setup/store';
import { NOW, at, body, find, mockStore, orderId, state } from '../../guides/13-store-05-orders/orders';

/**
 * Short 8FC — "Cancel an Order That Won't Be Filled" (the handbook's
 * "Cancelling an order", Department Store), on a phone, as the quartermaster.
 *
 * Avery Quinn submitted the same Class B Polo twice, and nothing has been paid
 * on either. The second order, ORD-2027-0053, is opened and given a reason.
 * Cancel order is asked once and backed out of with Keep order (asserted to
 * send nothing), then asked again and confirmed, which is asserted to POST
 * /store/orders/o53/cancel with exactly { reason, notifyMember: true }. With
 * nothing recorded the confirmation carries no money note and the cancelled
 * order has no Refund section; Payment, Waive payment, Change status, Balance
 * due and the Cancel order section itself are gone. Back on the Orders tab
 * the order reads Cancelled.
 *
 * The cancel answer follows cancel_order in
 * backend/app/services/storefront_service.py: status cancelled, cancelled_at
 * and the reason stamped, a member-visible timeline entry, amount_paid left
 * alone; the email rides send_status_updates, true by default
 * (models/storefront.py). 8DH covers the paid case. The rest of the store is
 * Chapter 6's mocks, and the browser clock is fixed at 7:30 PM on Friday,
 * September 17, 2027, Central time. Every name and number is invented.
 */

const FIRST = 'ORD-2027-0052';
const NUMBER = 'ORD-2027-0053';
const REASON = `Ordered twice; ${FIRST} is the one we will fill`;
const POLO = [{ product: 'Class B Polo', size: 'M', price: '35.00' }];

const AVERY_FIRST: Order = order('o52', FIRST, 'Avery Quinn', POLO, { paymentMethod: 'venmo', submittedAt: at(18) });
const AVERY: Order = order('o53', NUMBER, 'Avery Quinn', POLO, {
  paymentMethod: 'venmo',
  submittedAt: '2027-09-15T18:14:00Z',
});

const writes = {
  cancel: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8fc-cancelling-an-order', async ({ page }) => {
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
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') writes.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  state.orders = [AVERY, AVERY_FIRST, ...state.orders];
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  // Unconfigured, so every module shows, as the fixtures' `{}` already meant.
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: false, enabled_modules: [], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  // Registered after mockStore, so this answers first for its URL.
  await page.route('**/api/v1/store/orders/*/cancel', (route) => {
    const o = find(orderId(route));
    if (!o) return route.fulfill({ status: 404 });
    const sent = body(route);
    writes.cancel.push(sent);
    const reason = (sent.reason as string | undefined) ?? null;
    const next: Order = {
      ...o,
      status: 'cancelled',
      cancelledAt: NOW.toISOString(),
      cancellationReason: reason,
      events: [
        ...o.events,
        {
          id: 'ev-cancel',
          eventType: 'cancelled',
          fromStatus: o.status,
          toStatus: 'cancelled',
          message: reason ?? 'Order cancelled',
          isMemberVisible: true,
          createdBy: 'test-user-id',
          createdAt: NOW.toISOString(),
        },
      ],
    };
    state.orders = state.orders.map((candidate) => (candidate.id === o.id ? next : candidate));
    return json(route, next);
  });
  await page.goto(`${ADMIN_PATH}?tab=orders`);
  await settle(page);

  const main = page.getByRole('main');
  const list = main.locator('ul').filter({ has: page.getByRole('button', { name: /^Manage ORD-/ }) });
  const row = list.locator('li').filter({ hasText: NUMBER });
  const firstRow = list.locator('li').filter({ hasText: FIRST });
  await row.waitFor();
  const detail = page.getByRole('dialog', { name: `Order ${NUMBER}` });
  const cancelForm = detail.locator('form[aria-labelledby="order-cancel-heading"]');
  const ask = page.getByRole('dialog', { name: `Cancel ${NUMBER}?` });
  const warning = 'The order is cancelled and cannot be reopened, and the member is told why.';

  await recordShots(page, '8fc-cancelling-an-order', async (shot) => {
    await shot('hook', async () => {
      await centre(page, row);
      await expect(row).toContainText('Avery Quinn');
      await expect(firstRow).toContainText('Avery Quinn');
      await page.waitForTimeout(800);
    });

    await shot('reason', async () => {
      await tap(page, row.getByRole('button', { name: `Manage ${NUMBER}` }));
      await detail.locator('#cancel-reason').waitFor();
      await expect(detail.getByText('Balance due', { exact: true })).toBeVisible();
      await expect(detail.locator('#order-payment-heading')).toHaveCount(1);
      await expect(detail.locator('#order-refund-heading')).toHaveCount(0);
      const reason = cancelForm.locator('#cancel-reason');
      await centre(page, cancelForm);
      await page.waitForTimeout(600);
      await reason.pressSequentially(REASON, { delay: 40 });
    });

    await shot('keep', async () => {
      await tap(page, cancelForm.getByRole('button', { name: `Cancel ${NUMBER}` }));
      await ask.waitFor();
      // Nothing recorded, so no "Cancelling does not refund it" note.
      await expect(ask).toContainText(warning);
      await expect(ask).not.toContainText('refund');
      await page.waitForTimeout(1800);
      await tap(page, ask.getByRole('button', { name: 'Keep order', exact: true }));
      await expect(ask).toHaveCount(0);
      await expect(cancelForm).toBeVisible();
      await expect(cancelForm.locator('#cancel-reason')).toHaveValue(REASON);
      await page.waitForTimeout(500);
      expect(writes.cancel).toEqual([]);
    });

    await shot('confirm', async () => {
      await tap(page, cancelForm.getByRole('button', { name: `Cancel ${NUMBER}` }));
      await ask.waitFor();
      await page.waitForTimeout(900);
      await tap(page, ask.getByRole('button', { name: 'Cancel order', exact: true }));
      await expect.poll(() => writes.cancel).toEqual([{ reason: REASON, notifyMember: true }]);
      await page.getByText(`${NUMBER} cancelled`).waitFor();
    });

    await shot('cancelled', async () => {
      const notice = detail.getByText(/^Cancelled /);
      await expect(notice).toHaveText(`Cancelled Friday, September 17, 2027 at 7:30 PM — ${REASON}.`);
      await expect(detail.locator('#order-payment-heading')).toHaveCount(0);
      await expect(detail.locator('#order-waive-heading')).toHaveCount(0);
      await expect(detail.locator('#order-status-heading')).toHaveCount(0);
      await expect(detail.locator('#order-refund-heading')).toHaveCount(0);
      await expect(detail.locator('#order-cancel-heading')).toHaveCount(0);
      await expect(detail.getByText('Balance due', { exact: true })).toHaveCount(0);
      await centre(page, notice);
      await page.waitForTimeout(1500);
    });

    await shot('list', async () => {
      await tap(page, detail.getByRole('button', { name: 'Close', exact: true }));
      await expect(detail).toHaveCount(0);
      await expect(row).toContainText('Cancelled');
      // A cancelled order's balance is owed by nobody, so its row prints no "due".
      await expect(row).not.toContainText('due');
      await expect(firstRow).toContainText('$37.10 due');
      await centre(page, row);
      await page.waitForTimeout(1500);
    });
  });

  expect(writes.cancel).toHaveLength(1);
  expect([...writes.unmocked]).toEqual([]);
});
