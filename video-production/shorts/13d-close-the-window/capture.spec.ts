import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, FALL_WINDOW, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { NOW, mockStore, state } from '../../guides/13-store-07-vendor/vendor';

/**
 * Short 13d — "Close a Window, Get Your Vendor Order" (The Department Store,
 * Chapter 8, The Summary).
 *
 * On a phone, as the quartermaster, on the last evening of Fall Apparel 2027:
 * ordering is closed with the members' email on (asserted), and the Tally
 * shows the vendor quantities by size and the line detail of names to
 * embroider. The mocks are Chapter 8's. The browser clock is fixed at 9:00 PM
 * on Monday, September 20, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13d-close-the-window', async ({ page }) => {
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
  await page.goto(`${ADMIN_PATH}?tab=windows`);
  await settle(page);

  const main = page.getByRole('main');
  const card = main.locator('article').filter({ hasText: FALL_WINDOW.name });
  await card.waitFor();
  const closeDialog = page.getByRole('dialog', { name: 'Close ordering' });
  const tally = page.getByRole('dialog', { name: `Tally — ${FALL_WINDOW.name}` });

  await recordShots(page, '13d-close-the-window', async (shot) => {
    await shot('hook', async () => {
      await centre(page, card);
    });
    await shot('close', async () => {
      await tap(page, card.getByRole('button', { name: 'Close ordering' }));
      await closeDialog.waitFor();
      await expect(closeDialog.getByRole('checkbox', { name: /Email everyone who ordered/ })).toBeChecked();
      await page.waitForTimeout(600);
      await tap(page, closeDialog.getByRole('button', { name: 'Close ordering' }));
      await page.getByText('Ordering is closed').waitFor();
      await card.getByText('Closed', { exact: true }).waitFor();
    });
    await shot('tally', async () => {
      await tap(page, card.getByRole('button', { name: 'Tally' }));
      await tally.getByText('Order this from the vendor', { exact: true }).waitFor();
    });
    await shot('sizes', async () => {
      await centre(page, tally.getByText('Total units', { exact: true }));
    });
    await shot('lines', async () => {
      await centre(page, tally.getByText('Line detail', { exact: true }));
    });
    await shot('outro', async () => {
      await centre(page, tally.getByText('MORGAN', { exact: true }));
    });
  });

  expect(state.closed).toEqual({ notifyMembers: true });
});
