import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { NOW, mockNotices, state } from '../../guides/13-store-01-setup/notices';

/**
 * Short 13j — "The Nine Emails Your Store Sends" (The Department Store,
 * Chapter 2, What the Store Emails).
 *
 * On a phone, as the quartermaster, in Store Settings of a store already set
 * up: the notices panel, then the Status changes and Payment receipts
 * switches, looked at and left alone (nothing is saved, asserted). The
 * browser clock is fixed at 9 AM on Tuesday, August 31, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13j-nine-emails', async ({ page }) => {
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
  await mockNotices(page);
  await page.goto(`${ADMIN_PATH}?tab=settings`);
  await settle(page);

  const main = page.getByRole('main');
  const notices = main.getByText('Order window notices', { exact: true });
  await notices.waitFor();

  await recordShots(page, '13j-nine-emails', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(600);
    });
    await shot('list', async () => {
      await centre(page, notices);
    });
    await shot('status', async () => {
      await centre(page, main.locator('#settings-notice-sendStatusUpdates'));
    });
    await shot('receipts', async () => {
      await centre(page, main.locator('#settings-notice-sendPaymentReceipts'));
    });
    await shot('ceilings', async () => {
      await centre(page, main.getByText('Turning one off stops it for the whole department', { exact: false }));
    });
  });

  expect(state.saved).toHaveLength(0);
});
