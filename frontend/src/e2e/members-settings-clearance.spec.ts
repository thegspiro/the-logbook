import { expect, test } from '@playwright/test';
import { json, signIn } from './helpers';

/**
 * A department choosing what being not cleared to staff stops, on a phone and
 * at a desk.
 */
for (const size of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1440, height: 900 },
]) {
  test(`changing what a clearance reason stops, on a ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await signIn(page, { permissions: ['members.view', 'members.manage'] });
    let saved: { stops?: Record<string, Record<string, boolean>> } = {};
    await page.route('**/api/v1/organization/settings/clearance', (route) => {
      saved = route.request().postDataJSON() as typeof saved;
      return route.fulfill(json(saved));
    });
    await page.goto('/members/admin/settings/clearance');

    const reason = page.getByRole('region', { name: 'Out of compliance' });
    await expect(reason.getByRole('switch', { name: /Stop training seats/ })).toBeChecked();
    await reason.getByRole('switch', { name: /Stop events/ }).click();

    await expect(reason.getByRole('switch', { name: /Stop events/ })).toBeChecked();
    await expect.poll(() => saved.stops?.out_of_compliance?.events).toBe(true);
    // Every other choice goes with it, as it was.
    expect(saved.stops?.on_leave?.shift_signup).toBe(true);
    expect(saved.stops?.in_training?.training_seats).toBe(false);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
