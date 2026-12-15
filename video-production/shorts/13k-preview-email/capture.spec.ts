import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { ADMIN_PATH, PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { NOW, mockNotices, state } from '../../guides/13-store-01-setup/notices';

/**
 * Short 13k — "Preview Your Store Email Before You Send It" (The Department
 * Store, Chapter 2, What the Store Emails).
 *
 * On a phone, as the quartermaster, in Store Settings of a store already set
 * up: the order confirmation is previewed (asserted) and switched to phone
 * width. Nothing is sent (asserted). The browser clock is fixed at 9 AM on
 * Tuesday, August 31, 2027.
 */

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13k-preview-email', async ({ page }) => {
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
  const dialog = page.getByRole('dialog', { name: 'Order confirmation' });
  const openPreview = async () => {
    const button = main.getByRole('button', { name: 'Preview the Order confirmation email' });
    await centre(page, button);
    await tap(page, button);
    await dialog.waitFor();
    // The preview frame is sandboxed with no permissions, which also keeps
    // Playwright's scripts out of it, so its contents cannot be awaited.
    await page.locator('iframe[title="Order confirmation preview"]').waitFor();
    await page.waitForTimeout(1200);
  };

  await recordShots(page, '13k-preview-email', async (shot) => {
    await shot('hook', async () => {
      await centre(page, notices);
    });
    await shot('preview', async () => {
      await openPreview();
    });
    await shot('phone', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Phone width' }));
      await page.waitForTimeout(600);
    });
    await shot('catch', async () => {
      await page.waitForTimeout(800);
    });
    await shot('saved', async () => {
      await page.waitForTimeout(800);
    });
  });

  // The dev server runs React in StrictMode, which runs the preview's fetch
  // effect twice for one open; every other read on this page doubles too.
  expect(state.previews).toBeGreaterThan(0);
  expect(state.tests).toBe(0);
});
