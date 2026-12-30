import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * An officer deciding a proposed lapse from the Clearance to Staff page, on a
 * phone and at a desk.
 */
for (const size of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`marking a proposed member not cleared, on a ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await signIn(page, { permissions: ['members.view', 'members.confirm_clearance'] });
    let saved: unknown = null;
    await page.route('**/api/v1/users/*/clearance/holds/*/confirm', (route) => {
      saved = route.request().postDataJSON();
      return route.fulfill(
        json({
          clearance: { applies: true, cleared: false, can_see_reason: true, can_change: true, reasons: [], holds: [] },
          email_sent: true,
          shifts_released: 3,
        })
      );
    });
    await page.goto('/members/admin/clearance');

    const waiting = page.getByRole('region', { name: /^Waiting for an officer/ });
    await waiting.getByRole('button', { name: /^Mark not cleared/ }).click();
    const dialog = page.getByRole('dialog', { name: /not cleared to staff/ });
    await expect(dialog.getByText(/taken off 3 shifts/)).toBeVisible();
    await dialog.getByLabel(/^Message to the member/).fill('Class is Tuesday.');
    await dialog.getByRole('button', { name: 'Mark not cleared and email them' }).click();

    await expect(dialog).toBeHidden();
    expect(saved).toEqual({ note: 'Class is Tuesday.' });
    await expect(page.getByText(/Marked not cleared\. .* was emailed\./)).toBeVisible();
    // The signed-in officer's own entry offers no decision.
    await expect(page.getByRole('region', { name: /^Warned/ }).getByRole('button')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
