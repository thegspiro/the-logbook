import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { ADMIN_PATH, PERMISSIONS, order, type Order } from '../../guides/13-store-01-setup/store';
import { NOW, at, body, find, mockStore, orderId, state } from '../../guides/13-store-05-orders/orders';

/**
 * Short 8DH — "Cancel a Paid Order, Then Record the Refund" (the handbook's
 * "Cancelling an order" and "Recording a refund", Department Store), on a
 * phone, as the quartermaster.
 *
 * Jamie Ortiz paid $42.40 cash for a Station Hoodie the vendor has since
 * discontinued. Cancel order is asked first (the confirmation carries the
 * "Cancelling does not refund it" note) and asserted to POST
 * /store/orders/o51/cancel with exactly { reason, notifyMember: true }. The
 * cancelled order hides Payment and Change status and keeps Refund, whose
 * Amount to refund starts at the $42.40 paid. Record refund is asked again
 * ("Refund $42.40 to Jamie Ortiz?") and asserted to POST
 * /store/orders/o51/refund with exactly { amount: 42.4, reason,
 * notifyMember: true }; the order then reads Refunded.
 *
 * The cancel and refund answers follow cancel_order / refund_order in
 * backend/app/services/storefront_service.py: cancelling leaves amount_paid
 * alone, and a refund of everything paid sets the payment status to refunded
 * while the order stays cancelled. The rest of the store is Chapter 6's mocks.
 * The browser clock is fixed at 7:30 PM on Friday, September 17, 2027, Central
 * time, which the order dialog shows; the Chapter 6 comments call it Thursday
 * the 16th. Every name and number is invented.
 */

const NUMBER = 'ORD-2027-0051';
const CANCEL_REASON = 'The vendor discontinued this hoodie';
const REFUND_REASON = 'Full refund, handed back in cash';

const JAMIE: Order = order('o51', NUMBER, 'Jamie Ortiz', [{ product: 'Station Hoodie', size: 'L', price: '40.00' }], {
  paymentMethod: 'cash',
  status: 'paid',
  amountPaid: '42.40',
  paymentReference: 'Handed over at drill',
  paidAt: '2027-09-15T23:00:00Z',
  submittedAt: at(18),
});

const writes = {
  cancel: [] as Record<string, unknown>[],
  refund: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

const replace = (next: Order) => {
  state.orders = state.orders.map((o) => (o.id === next.id ? next : o));
  return next;
};

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dh-record-a-refund', async ({ page }) => {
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

  state.orders = [JAMIE, ...state.orders];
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
  // Registered after mockStore, so these answer first for their URLs.
  await page.route('**/api/v1/store/orders/*/cancel', (route) => {
    const o = find(orderId(route));
    if (!o) return route.fulfill({ status: 404 });
    const sent = body(route);
    writes.cancel.push(sent);
    const reason = (sent.reason as string | undefined) ?? null;
    return json(
      route,
      replace({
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
      })
    );
  });
  await page.route('**/api/v1/store/orders/*/refund', (route) => {
    const o = find(orderId(route));
    if (!o) return route.fulfill({ status: 404 });
    const sent = body(route);
    writes.refund.push(sent);
    const left = Number(o.amountPaid) - Number(sent.amount);
    return json(
      route,
      replace({
        ...o,
        amountPaid: left.toFixed(2),
        balanceDue: (Number(o.total) - left).toFixed(2),
        paymentStatus: left <= 0 ? 'refunded' : 'partial',
        events: [
          ...o.events,
          {
            id: 'ev-refund',
            eventType: 'refunded',
            fromStatus: null,
            toStatus: null,
            message: (sent.reason as string | undefined) ?? `Refund of ${String(sent.amount)} recorded`,
            isMemberVisible: true,
            createdBy: 'test-user-id',
            createdAt: NOW.toISOString(),
          },
        ],
      })
    );
  });
  await page.goto(`${ADMIN_PATH}?tab=orders`);
  await settle(page);

  const main = page.getByRole('main');
  const list = main.locator('ul').filter({ has: page.getByRole('button', { name: /^Manage ORD-/ }) });
  const row = list.locator('li').filter({ hasText: NUMBER });
  await row.waitFor();
  const detail = page.getByRole('dialog', { name: `Order ${NUMBER}` });
  const cancelForm = detail.locator('form[aria-labelledby="order-cancel-heading"]');
  const refundForm = detail.locator('form[aria-labelledby="order-refund-heading"]');
  const askCancel = page.getByRole('dialog', { name: `Cancel ${NUMBER}?` });
  const askRefund = page.getByRole('dialog', { name: 'Refund $42.40 to Jamie Ortiz?' });

  await recordShots(page, '8dh-record-a-refund', async (shot) => {
    await shot('hook', async () => {
      await centre(page, row);
      await expect(row).toContainText('Jamie Ortiz');
      await page.waitForTimeout(800);
    });

    await shot('reason', async () => {
      await tap(page, row.getByRole('button', { name: `Manage ${NUMBER}` }));
      await detail.locator('#refund-amount').waitFor();
      await expect(detail.getByText('Paid', { exact: true }).first()).toBeVisible();
      const reason = cancelForm.locator('#cancel-reason');
      await centre(page, reason);
      await reason.pressSequentially(CANCEL_REASON, { delay: 45 });
    });

    await shot('warns', async () => {
      await tap(page, cancelForm.getByRole('button', { name: `Cancel ${NUMBER}` }));
      await askCancel.waitFor();
      await expect(askCancel).toContainText(
        'The order is cancelled and cannot be reopened, and the member is told why. $42.40 has been recorded on this order. Cancelling does not refund it — use Refund to record the money going back.'
      );
      await page.waitForTimeout(1200);
    });

    await shot('cancelled', async () => {
      await tap(page, askCancel.getByRole('button', { name: 'Cancel order', exact: true }));
      await expect.poll(() => writes.cancel).toEqual([{ reason: CANCEL_REASON, notifyMember: true }]);
      await page.getByText(`${NUMBER} cancelled`).waitFor();
      const notice = detail.getByText(/^Cancelled /);
      await expect(notice).toContainText(
        `— ${CANCEL_REASON}. $42.40 is still recorded as paid; use Refund to record it going back.`
      );
      await expect(detail.locator('#order-payment-heading')).toHaveCount(0);
      await expect(detail.locator('#order-status-heading')).toHaveCount(0);
      // The notice in the middle, the Refund section that stays just below it.
      await centre(page, notice);
      await page.waitForTimeout(1500);
    });

    await shot('amount', async () => {
      const amount = refundForm.locator('#refund-amount');
      await expect(amount).toHaveValue('42.40');
      await centre(page, refundForm);
      await page.waitForTimeout(1200);
      await refundForm.locator('#refund-reason').pressSequentially(REFUND_REASON, { delay: 45 });
    });

    await shot('asks', async () => {
      await tap(page, refundForm.getByRole('button', { name: 'Record refund' }));
      await askRefund.waitFor();
      await expect(askRefund).toContainText(
        'Records $42.40 going back to the member, who is emailed the reason. Send the money itself the way it came in.'
      );
      await page.waitForTimeout(800);
    });

    await shot('done', async () => {
      await tap(page, askRefund.getByRole('button', { name: 'Refund $42.40' }));
      await expect.poll(() => writes.refund).toEqual([{ amount: 42.4, reason: REFUND_REASON, notifyMember: true }]);
      await page.getByText('Refund recorded').waitFor();
      await expect(refundForm).toHaveCount(0);
      const badge = detail.getByText('Refunded', { exact: true });
      await expect(badge).toBeVisible();
      await centre(page, badge);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.refund).toBeNull();
  expect([...writes.unmocked]).toEqual([]);
});
