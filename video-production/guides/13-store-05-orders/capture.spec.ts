import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../13-store-01-setup/store';
import { NOW, mockStore, state } from './orders';

/**
 * The Department Store, Chapter 6 — "Working the Orders", on a landscape
 * tablet, from the quartermaster's seat.
 *
 * Nine Fall Apparel orders sit with their two badges out of step: paid but
 * not yet sent to the vendor, ready for pickup but unpaid. In Settings the
 * unpaid-order rule is switched to "Payment required before pickup" and saved
 * (asserted). Back on the orders, Casey's Venmo order is changed to Cash and
 * marked paid in full (asserted), the list is filtered to Zelle, Jordan's row
 * is marked paid in one tap (asserted), a typed payment above Morgan's balance
 * is refused with the server's wording and then recorded at the balance
 * (both asserted), half of Taylor's order is refunded behind a confirmation
 * (asserted), Alex's reported Cash App payment is marked not received
 * (asserted), and two batches go through "Mark selected paid" and "Set
 * status" (both asserted). Every name, handle and number is invented. The
 * browser clock is fixed at 7:30 PM on Thursday, September 16, 2027.
 */

const SCREEN = { width: 1180, height: 820 };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-05-orders', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  await page.goto(`${ADMIN_PATH}?tab=orders`);
  await settle(page);

  const main = page.getByRole('main');
  const list = main.locator('ul').filter({ has: page.getByRole('button', { name: /^Manage ORD-/ }) });
  const row = (number: string) => list.locator('li').filter({ hasText: number });
  await row('ORD-2027-0050').waitFor();
  const detail = (number: string) => page.getByRole('dialog', { name: `Order ${number}` });
  const manage = async (number: string) => {
    await tap(page, row(number).getByRole('button', { name: `Manage ${number}` }));
    await detail(number).locator('#payment-amount').or(detail(number).locator('#refund-amount')).first().waitFor();
  };
  const close = async (number: string) => {
    await tap(page, detail(number).getByRole('button', { name: 'Close', exact: true }));
    await detail(number).waitFor({ state: 'hidden' });
  };
  const methodFilter = main.locator('#order-method-filter');

  await recordShots(page, '13-store-05-orders', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
    });
    await shot('two', async () => {
      await centre(page, row('ORD-2027-0045'));
    });
    await shot('apart', async () => {
      await centre(page, row('ORD-2027-0046'));
    });

    const policy = (name: string) => main.getByRole('radio', { name: new RegExp(`^${name}`) });
    await shot('rule', async () => {
      await tap(page, main.getByRole('tab', { name: /Store Settings/ }));
      await centre(page, main.getByText('What happens to an unpaid order?', { exact: true }));
    });
    await shot('none', async () => {
      await centre(page, policy('No payment gate'));
    });
    await shot('pickup', async () => {
      await tap(page, policy('Payment required before pickup'));
      await expect(policy('Payment required before pickup')).toBeChecked();
    });
    await shot('vendor', async () => {
      await centre(page, policy('Payment required before the vendor order'));
    });
    await shot('compare', async () => {
      await page.waitForTimeout(800);
    });
    await shot('anytime', async () => {
      await tap(page, main.getByRole('button', { name: 'Save settings' }));
      await page.getByText('Store settings saved').waitFor();
    });

    await shot('paidby', async () => {
      await tap(page, main.getByRole('tab', { name: /Orders & Payments/ }));
      await row('ORD-2027-0043').waitFor();
      await manage('ORD-2027-0043');
      const casey = detail('ORD-2027-0043');
      await centre(page, casey.locator('#payment-method'));
      await choose(page, casey.locator('#payment-method'), 'cash');
    });
    await shot('treasurer', async () => {
      await tap(page, detail('ORD-2027-0043').getByRole('button', { name: /^Mark paid in full/ }));
      await page.getByText('Marked paid in full').waitFor();
      await close('ORD-2027-0043');
    });
    await shot('filter', async () => {
      await choose(page, methodFilter, 'zelle');
      await row('ORD-2027-0050').waitFor({ state: 'detached' });
      await row('ORD-2027-0044').waitFor();
    });
    await shot('markpaid', async () => {
      await tap(page, row('ORD-2027-0044').getByRole('button', { name: 'Mark ORD-2027-0044 paid' }));
      await page.getByText('ORD-2027-0044 marked paid').waitFor();
    });
    await shot('balance', async () => {
      await choose(page, methodFilter, '');
      await row('ORD-2027-0048').waitFor();
      await centre(page, row('ORD-2027-0048'));
    });

    const morgan = detail('ORD-2027-0048');
    await shot('partial', async () => {
      await manage('ORD-2027-0048');
      await centre(page, morgan.locator('#payment-amount'));
      await morgan.locator('#payment-amount').fill('');
      await morgan.locator('#payment-amount').pressSequentially('50', { delay: 120 });
    });
    await shot('refused', async () => {
      await tap(page, morgan.getByRole('button', { name: 'Record payment' }));
      await morgan.getByText('still owed on this order', { exact: false }).first().waitFor();
    });
    await shot('owed', async () => {
      await morgan.locator('#payment-amount').fill('');
      await morgan.locator('#payment-amount').pressSequentially('38.30', { delay: 120 });
      await tap(page, morgan.getByRole('button', { name: 'Record payment' }));
      await page.getByText('Payment recorded').waitFor();
    });
    await shot('waive', async () => {
      await close('ORD-2027-0048');
    });

    const taylor = detail('ORD-2027-0047');
    await shot('refund', async () => {
      await manage('ORD-2027-0047');
      await centre(page, taylor.locator('#refund-amount'));
      await taylor.locator('#refund-amount').fill('');
      await taylor.locator('#refund-amount').pressSequentially('42.40', { delay: 120 });
      await taylor.locator('#refund-reason').pressSequentially('One hoodie returned unworn', { delay: 40 });
    });
    const ask = page.getByRole('dialog', { name: 'Refund $42.40 to Taylor Brooks?' });
    await shot('asks', async () => {
      await tap(page, taylor.getByRole('button', { name: 'Record refund' }));
      await ask.waitFor();
    });
    await shot('wayin', async () => {
      await tap(page, ask.getByRole('button', { name: 'Refund $42.40' }));
      await page.getByText('Refund recorded').waitFor();
      await close('ORD-2027-0047');
    });

    const alex = detail('ORD-2027-0042');
    const notReceived = page.getByRole('dialog', { name: 'Mark this payment as not received?' });
    await shot('reported', async () => {
      await manage('ORD-2027-0042');
      await centre(page, alex.getByText('The member reported paying', { exact: false }));
    });
    await shot('notreceived', async () => {
      await tap(page, alex.getByRole('button', { name: 'Not received' }));
      await notReceived.waitFor();
    });
    await shot('owing', async () => {
      await tap(page, notReceived.getByRole('button', { name: 'Not received' }));
      await page.getByText('Payment marked as not received').waitFor();
      await close('ORD-2027-0042');
    });

    const select = (number: string) => tap(page, row(number).getByRole('checkbox', { name: `Select order ${number}` }));
    await shot('bulk', async () => {
      await select('ORD-2027-0046');
      await select('ORD-2027-0049');
      await select('ORD-2027-0050');
      await centre(page, main.getByRole('button', { name: 'Mark selected paid' }));
    });
    await shot('bulkpaid', async () => {
      await tap(page, main.getByRole('button', { name: 'Mark selected paid' }));
      await page.getByText('3 orders marked paid').waitFor();
    });
    await shot('ready', async () => {
      await select('ORD-2027-0044');
      await select('ORD-2027-0045');
      await select('ORD-2027-0049');
      await select('ORD-2027-0050');
      await expect(main.locator('#bulk-status')).toHaveValue('ready_for_pickup');
      await tap(page, main.getByRole('button', { name: 'Set status' }));
      await page.getByText('4 orders updated').waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.settingsSaves).toHaveLength(1);
  expect(state.settingsSaves[0]).toMatchObject({ paymentPolicy: 'before_pickup' });
  expect(state.markPaid.o43).toMatchObject({ paymentMethod: 'cash', notifyMember: true });
  expect(state.markPaid.o44).toMatchObject({ paymentMethod: 'zelle', notifyMember: true });
  expect(state.payments).toEqual([
    expect.objectContaining({ amount: 50, markPaid: true }),
    expect.objectContaining({ amount: 38.3, markPaid: true }),
  ]);
  expect(state.refund).toMatchObject({ amount: 42.4, reason: 'One hoodie returned unworn', notifyMember: true });
  expect(state.rejected).toEqual({ notifyMember: true });
  expect(state.bulkPaid).toMatchObject({ orderIds: ['o46', 'o49', 'o50'], notifyMembers: true });
  expect(state.bulkStatus).toMatchObject({
    orderIds: ['o44', 'o45', 'o49', 'o50'],
    status: 'ready_for_pickup',
    notifyMembers: true,
  });
});
