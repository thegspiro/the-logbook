import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { mockNotices, state as store } from '../../guides/13-store-01-setup/notices';
import { STORE_TEMPLATES, mock, templates } from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 13n — "Why Your Reworded Email Never Arrived" (The Department Store,
 * Chapter 2, What the Store Emails).
 *
 * On a phone. In Email Templates, "Store — Order Placed With the Vendor" has
 * already been reworded and saved. In Store Settings its notice, Vendor order
 * updates, is off; it is switched on and saved (asserted). The template mocks
 * are Secretary Chapter 6's, the store's are the setup chapter's.
 */

const VENDOR_TEMPLATE = 'Store — Order Placed With the Vendor';
const OLD_LINE = 'Your order has been placed with the vendor.';
const NEW_LINE = "Good news: we've placed your order with the vendor.";

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13n-reworded-never-arrived', async ({ page }) => {
  test.setTimeout(300_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  const shipped = STORE_TEMPLATES.storefront_vendor_order_placed;
  const vendor = templates.find((t) => t.template_type === 'storefront_vendor_order_placed');
  if (!shipped || !vendor) throw new Error('no vendor-order template in the mocks');
  vendor.html_body = shipped.html.replace(OLD_LINE, NEW_LINE);
  vendor.is_customized = true;

  await prepare(page);
  // settings.manage: the Email Templates page and its endpoints require it.
  await signIn(page, { permissions: [...PERMISSIONS, 'settings.manage'] });
  await mock(page);
  await mockNotices(page, { sendVendorOrderUpdates: false });
  await page.goto('/communications/email-templates');

  const main = page.getByRole('main');
  const filter = main.getByRole('textbox', { name: 'Filter templates' });
  const list = main
    .locator('div.card')
    .filter({ has: page.getByRole('textbox', { name: 'Filter templates' }) })
    .last();
  const row = list.getByRole('button', { name: new RegExp(`^${VENDOR_TEMPLATE}`) });
  await list.getByRole('button', { name: /^Welcome Email/ }).waitFor({ timeout: 15_000 });
  await settle(page);
  const notice = main.locator('#settings-notice-sendVendorOrderUpdates');

  await recordShots(page, '13n-reworded-never-arrived', async (shot) => {
    await shot('hook', async () => {
      await tap(page, filter);
      await filter.pressSequentially('Store', { delay: 60 });
      await row.waitFor();
      await centre(page, row);
      await tap(page, row);
      await expect(main.locator('#template-html')).toHaveValue(vendor.html_body);
    });
    await shot(
      'words',
      async () => {
        // The body opens on the hidden preheader's raw HTML; the preview shows
        // the reworded sentence the way a member would read it.
        await tap(page, main.getByRole('button', { name: 'Preview', exact: true }));
        const preview = main.locator('iframe[title="Email template preview"]');
        await preview.waitFor();
        await expect(page.frameLocator('iframe[title="Email template preview"]').getByText(NEW_LINE)).toBeVisible();
        await centre(page, preview);
        await page.waitForTimeout(800);
      },
      async () => {
        await page.goto(`${ADMIN_PATH}?tab=settings`);
        await settle(page);
        await notice.waitFor();
      }
    );
    await shot('switch', async () => {
      await expect(notice).not.toBeChecked();
      await centre(page, notice);
    });
    await shot('on', async () => {
      await tap(page, notice);
      await expect(notice).toBeChecked();
      const save = main.getByRole('button', { name: 'Save settings' });
      await centre(page, save);
      await tap(page, save);
      await page.getByText('Store settings saved').waitFor();
    });
    await shot('rule', async () => {
      await centre(page, notice);
    });
  });

  expect(store.saved).toHaveLength(1);
  expect(store.saved[0]).toMatchObject({ sendVendorOrderUpdates: true });
});
