import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, FALL_WINDOW, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { NOW, PO, VENDOR, mockStore, state } from '../../guides/13-store-07-vendor/vendor';

/**
 * Short 13i — "Tell the Vendor, Tell the Members, One Click" (The Department
 * Store, Chapter 8, Tell the Vendor, Then Tell the Members).
 *
 * On a phone, as the quartermaster: Fall Apparel 2027 is already closed. The
 * vendor order is recorded with the members' email on (asserted), and the
 * toast names twelve orders advanced and two held back unpaid. The mocks are
 * Chapter 8's; the vendor and its order number are invented. The browser
 * clock is fixed at 9:00 PM on Monday, September 20, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13i-tell-vendor-members', async ({ page }) => {
  test.setTimeout(300_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  state.window = { ...state.window, status: 'closed', closedAt: '2027-09-21T01:00:00Z' };
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mockStore(page);
  await page.goto(`${ADMIN_PATH}?tab=windows`);
  await settle(page);

  const main = page.getByRole('main');
  const card = main.locator('article').filter({ hasText: FALL_WINDOW.name });
  await card.getByText('Closed', { exact: true }).waitFor();
  const vendor = page.getByRole('dialog', { name: 'Record vendor order' });

  await recordShots(page, '13i-tell-vendor-members', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card.getByRole('button', { name: 'Record vendor order' }));
    });
    await shot('record', async () => {
      await tap(page, card.getByRole('button', { name: 'Record vendor order' }));
      await vendor.locator('#vendor-name').waitFor();
      await vendor.locator('#vendor-name').pressSequentially(VENDOR, { delay: 40 });
      await vendor.locator('#vendor-ref').pressSequentially(PO, { delay: 60 });
      await vendor.locator('#vendor-delivery').fill('2027-10-26');
    });
    await shot('three', async () => {
      const email = vendor.getByRole('checkbox', { name: 'Email everyone who ordered' });
      await expect(email).toBeChecked();
      await centre(page, email);
    });
    await shot('skipped', async () => {
      // Pressed here, not in 'three': the toast this line reads from would
      // time out during that shot's narration.
      await tap(page, vendor.getByRole('button', { name: 'Record vendor order' }));
      await page.getByText('12 orders marked ordered · 2 held back, unpaid').waitFor();
    });
    await shot('wanted', async () => {
      await card.getByRole('button', { name: 'Update vendor order' }).waitFor();
      await centre(page, card);
    });
  });

  expect(state.vendor).toEqual({
    vendorName: VENDOR,
    vendorReference: PO,
    expectedDeliveryDate: '2027-10-26',
    advanceOrders: true,
    notifyMembers: true,
  });
});
