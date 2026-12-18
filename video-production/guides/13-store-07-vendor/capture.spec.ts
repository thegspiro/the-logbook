import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, FALL_WINDOW, PERMISSIONS } from '../13-store-01-setup/store';
import { NOW, PO, VENDOR, mockStore, state } from './vendor';

/**
 * The Department Store, Chapter 8 — "Closing the Window and Calling the
 * Vendor", on a landscape tablet.
 *
 * On the last evening of Fall Apparel 2027 the quartermaster closes ordering
 * with the members' email on (asserted) and opens the Tally: fourteen orders,
 * the vendor quantities by size, the two orders held back unpaid under the
 * strictest payment rule, and the line detail of names to embroider. The
 * vendor order is recorded (asserted) and the toast names twelve advanced and
 * two held back. The orders, filtered to Unpaid, are the chase list; the CSV
 * export is downloaded (asserted). "Mark fulfilled" on the window is refused
 * while orders are still open. The vendor and every name, number and
 * reference are invented. The browser clock is fixed at 9:00 PM on Monday,
 * September 20, 2027.
 */

const SCREEN = { width: 1180, height: 820 };

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13-store-07-vendor', async ({ page }) => {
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
  await page.goto(`${ADMIN_PATH}?tab=windows`);
  await settle(page);

  const main = page.getByRole('main');
  const card = main.locator('article').filter({ hasText: FALL_WINDOW.name });
  await card.waitFor();
  const closeDialog = page.getByRole('dialog', { name: 'Close ordering' });
  const tally = page.getByRole('dialog', { name: `Tally — ${FALL_WINDOW.name}` });
  const vendor = page.getByRole('dialog', { name: 'Record vendor order' });

  await recordShots(page, '13-store-07-vendor', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card);
    });
    await shot('close', async () => {
      await tap(page, card.getByRole('button', { name: 'Close ordering' }));
      await closeDialog.waitFor();
      await expect(closeDialog.getByRole('checkbox', { name: /Email everyone who ordered/ })).toBeChecked();
    });
    await shot('closed', async () => {
      await tap(page, closeDialog.getByRole('button', { name: 'Close ordering' }));
      await page.getByText('Ordering is closed').waitFor();
      await card.getByText('Closed', { exact: true }).waitFor();
    });
    await shot('tally', async () => {
      await tap(page, card.getByRole('button', { name: 'Tally' }));
      await tally.getByText('Order this from the vendor', { exact: true }).waitFor();
    });
    await shot('vendorlist', async () => {
      await centre(page, tally.getByText('Total units', { exact: true }));
    });
    await shot('held', async () => {
      await centre(page, tally.getByText(/^Held back — unpaid/));
    });
    await shot('chase', async () => {
      await page.waitForTimeout(800);
    });
    await shot('lines', async () => {
      await centre(page, tally.getByText('Line detail', { exact: true }));
    });
    await shot('twotables', async () => {
      await centre(page, tally.getByText('MORGAN', { exact: true }));
    });
    await shot('placed', async () => {
      await tap(page, tally.getByRole('button', { name: 'Close', exact: true }));
      await tally.waitFor({ state: 'hidden' });
      await tap(page, card.getByRole('button', { name: 'Record vendor order' }));
      await vendor.locator('#vendor-name').waitFor();
      await vendor.locator('#vendor-name').pressSequentially(VENDOR, { delay: 40 });
      await vendor.locator('#vendor-ref').pressSequentially(PO, { delay: 60 });
      await vendor.locator('#vendor-delivery').fill('2027-10-26');
    });
    await shot('three', async () => {
      await expect(vendor.getByRole('checkbox', { name: 'Email everyone who ordered' })).toBeChecked();
      await tap(page, vendor.getByRole('button', { name: 'Record vendor order' }));
      await page.getByText('12 orders marked ordered · 2 held back, unpaid').waitFor();
    });
    await shot('skipped', async () => {
      await card.getByRole('button', { name: 'Update vendor order' }).waitFor();
      await page.waitForTimeout(600);
    });
    await shot('wanted', async () => {
      await page.waitForTimeout(800);
    });
    await shot('unpaid', async () => {
      await tap(page, main.getByRole('tab', { name: /Orders & Payments/ }));
      await main.locator('#order-payment-filter').waitFor();
      await choose(page, main.locator('#order-payment-filter'), 'unpaid');
      await main.getByText('ORD-2027-0042', { exact: false }).waitFor({ state: 'detached' });
      await main.getByText('ORD-2027-0051 — Jamie Ortiz', { exact: true }).waitFor();
    });
    await shot('export', async () => {
      await choose(page, main.locator('#order-payment-filter'), '');
      const [download] = await Promise.all([
        page.waitForEvent('download'),
        tap(page, main.getByRole('button', { name: 'Export CSV' })),
      ]);
      expect(download.suggestedFilename()).toBe('store_orders.csv');
    });
    await shot('heldcol', async () => {
      await page.waitForTimeout(800);
    });
    await shot('fulfil', async () => {
      await tap(page, main.getByRole('tab', { name: /Selling/ }));
      await card.waitFor();
      await tap(page, card.getByRole('button', { name: 'Mark fulfilled' }));
      await page.getByText('14 orders are not fulfilled or cancelled yet', { exact: false }).waitFor();
    });
    await shot('outro', async () => {
      await page.waitForTimeout(800);
    });
  });

  expect(state.closed).toEqual({ notifyMembers: true });
  expect(state.vendor).toEqual({
    vendorName: VENDOR,
    vendorReference: PO,
    expectedDeliveryDate: '2027-10-26',
    advanceOrders: true,
    notifyMembers: true,
  });
  expect(state.exports).toHaveLength(1);
  expect(state.fulfilAttempts).toBe(1);
});
