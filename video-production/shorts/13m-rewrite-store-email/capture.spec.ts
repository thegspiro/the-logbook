import { expect, test } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { PERMISSIONS } from '../../guides/13-store-01-setup/store';
import { STORE_TEMPLATES, mock, state } from '../../guides/07-secretary-08-email-templates/templates';

/**
 * Short 13m — "Rewrite What Your Store Emails Say" (The Department Store,
 * Chapter 2, What the Store Emails).
 *
 * On a phone, in Communications → Email Templates: the filter finds the ten
 * store templates, "Store — Order Placed With the Vendor" (its shipped
 * wording, generated from the backend) gets a new opening line, the
 * Available Variables list is opened at the vendor and delivery variable, and
 * the save is asserted as one html_body PUT. The mocks are Secretary
 * Chapter 6's.
 */

const VENDOR_TEMPLATE = 'Store — Order Placed With the Vendor';
const SHIPPED = STORE_TEMPLATES.storefront_vendor_order_placed;
const OLD_LINE = 'Your order has been placed with the vendor.';
const NEW_LINE = "Good news: we've placed your order with the vendor.";

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 13m-rewrite-store-email', async ({ page }) => {
  test.setTimeout(300_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  if (!SHIPPED) throw new Error('store-templates.json has no vendor-order template');
  await prepare(page);
  // settings.manage: the Email Templates page and its endpoints require it.
  await signIn(page, { permissions: [...PERMISSIONS, 'settings.manage'] });
  await mock(page);
  await page.goto('/communications/email-templates');

  const main = page.getByRole('main');
  const filter = main.getByRole('textbox', { name: 'Filter templates' });
  const list = main
    .locator('div.card')
    .filter({ has: page.getByRole('textbox', { name: 'Filter templates' }) })
    .last();
  const row = (name: string) => list.getByRole('button', { name: new RegExp(`^${name}`) });
  const html = main.locator('#template-html');
  await row('Welcome Email').waitFor({ timeout: 15_000 });
  await settle(page);
  // Start with every group closed, so the filter is what opens the store's.
  const open = list.locator('button[aria-expanded="true"]');
  while ((await open.count()) > 0) await open.first().click();
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);

  await recordShots(page, '13m-rewrite-store-email', async (shot) => {
    await shot('hook', async () => {
      await centre(page, filter);
    });
    await shot('find', async () => {
      await tap(page, filter);
      await filter.pressSequentially('Store', { delay: 60 });
      await row(VENDOR_TEMPLATE).waitFor();
      await centre(page, row('Store — Order Confirmation'));
    });
    await shot('ten', async () => {
      await centre(page, row('Store — Order Cancelled'));
    });
    await shot('edit', async () => {
      await centre(page, row(VENDOR_TEMPLATE));
      await tap(page, row(VENDOR_TEMPLATE));
      await expect(main.locator('#template-subject')).toHaveValue(SHIPPED.subject);
      // The body opens with a hidden preheader of HTML entities. Scroll the
      // field to the opening line before it comes into view, so the shot
      // starts on the words being replaced rather than on that markup. The
      // height of the text before the line, measured by briefly setting the
      // field to just that text, accounts for wrapped lines.
      await html.evaluate((el, line) => {
        const area = el as HTMLTextAreaElement;
        const full = area.value;
        const at = full.indexOf(line);
        if (at < 0) throw new Error('the opening line is not in the body');
        area.value = full.slice(0, at);
        const before = area.scrollHeight;
        area.value = full;
        area.focus();
        area.setSelectionRange(at, at + line.length);
        area.scrollTop = Math.max(0, before - area.clientHeight / 3);
      }, OLD_LINE);
      await centre(page, html);
      await html.pressSequentially(NEW_LINE, { delay: 35 });
      await expect(html).toHaveValue(SHIPPED.html.replace(OLD_LINE, NEW_LINE));
    });
    await shot('vars', async () => {
      await tap(page, main.getByRole('button', { name: /^Available Variables \(\d+\)/ }));
      await centre(page, main.getByRole('button', { name: '{{window_extra_html}}', exact: true }));
    });
    await shot('careful', async () => {
      await centre(page, main.getByRole('button', { name: 'Reset', exact: true }));
    });
    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save', exact: true });
      await centre(page, save);
      await tap(page, save);
      await expect(page.getByText('Template saved').last()).toBeVisible();
    });
  });

  expect(state.puts).toEqual([
    { id: 'tpl-storefront_vendor_order_placed', body: { html_body: SHIPPED.html.replace(OLD_LINE, NEW_LINE) } },
  ]);
});
