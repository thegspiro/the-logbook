/**
 * A status pill beside its text goes under it on a phone.
 *
 * Both rows put a pill that cannot shrink beside text that can. At 390px My
 * Training's "Expires Jan 21, 2027 · 30 days" left "CPR / BLS Provider" one
 * word a line, and saving the phone navigation bar halved the width of its
 * description when "All changes saved" appeared.
 */

import { expect, test } from '@playwright/test';
import { signIn } from './helpers';

const PHONE = { width: 390, height: 844 };

test.describe('Status pills on a phone', () => {
  test("My Training: an expiring certification's name stays on one line", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await signIn(page);
    await page.route('**/api/v1/training/module-config/my-training', (route) =>
      route.fulfill({
        json: {
          visibility: { show_certification_status: true },
          certifications: [
            {
              id: 'cert-1',
              course_name: 'CPR / BLS Provider',
              expiration_date: '2027-01-21',
              is_expired: false,
              days_until_expiry: 30,
            },
          ],
        },
      })
    );
    await page.goto('/training/my-training');

    const row = page.getByRole('listitem').filter({ hasText: 'Expires Jan 21, 2027' });
    const name = row.getByText('CPR / BLS Provider', { exact: true });
    await name.scrollIntoViewIfNeeded();
    const lines = await name.evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    });
    expect(lines).toBe(1);
  });

  test('My Account: saving the phone navigation bar does not squeeze its description', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await signIn(page);
    await page.route('**/api/v1/users/me/bottom-navigation', (route) =>
      route.fulfill({ json: route.request().postDataJSON() as unknown })
    );
    await page.goto('/account?tab=appearance');

    const description = page.getByText(/Choose the two tabs beside Add/);
    await description.scrollIntoViewIfNeeded();
    const width = () => description.evaluate((el) => el.getBoundingClientRect().width);
    const before = await width();

    const slot = page.getByLabel('Left of Add');
    const options = await slot
      .locator('option:not([disabled])')
      .evaluateAll((els) => els.map((el) => el.getAttribute('value')));
    const current = await slot.inputValue();
    const other = options.find((value) => value !== current);
    if (!other) throw new Error('the bar offers no other tab to choose');
    await slot.selectOption(other);
    await expect(page.getByText('All changes saved')).toBeVisible();

    expect(await width()).toBe(before);
  });
});
