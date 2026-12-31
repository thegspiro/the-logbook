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

  test(`choosing the training that clears a member, on a ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await signIn(page, { permissions: ['members.view', 'members.manage', 'members.confirm_clearance'] });
    let saved: { clearing_program_ids?: string[]; stops?: unknown } = {};
    await page.route('**/api/v1/training/programs/programs?*', (route) =>
      route.fulfill(json([{ id: 'recruit', name: 'Recruit School', active: true }]))
    );
    await page.route('**/api/v1/organization/settings/clearance', (route) => {
      saved = route.request().postDataJSON() as typeof saved;
      return route.fulfill(json(saved));
    });
    await page.goto('/members/admin/settings/clearance');

    await expect(page.getByRole('switch', { name: 'New probationary members start not cleared' })).toBeChecked();
    await page.getByRole('checkbox', { name: 'Recruit School' }).check();

    await expect.poll(() => saved.clearing_program_ids).toEqual(['recruit']);
    // The switches below it are saved on their own, so they are left out here.
    expect(saved.stops).toBeUndefined();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });

  test(`setting how long a lapse waits, on a ${size.name}`, async ({ page }) => {
    await page.setViewportSize({ width: size.width, height: size.height });
    await signIn(page, { permissions: ['members.view', 'members.manage'] });
    let saved: { dues?: unknown; minimum_notice_days?: number } = {};
    await page.route('**/api/v1/organization/settings/clearance-lapses', (route) => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      saved = route.request().postDataJSON() as typeof saved;
      return route.fulfill(json(saved));
    });
    await page.goto('/members/admin/settings/clearance');

    const dues = page.getByRole('region', { name: 'Dues are unpaid' });
    await dues.getByRole('switch').click();
    await dues.getByLabel('Grace period').fill('45');

    await expect.poll(() => saved.dues).toEqual({ enabled: true, warn_days: 7, grace_days: 45 });
    expect(saved.minimum_notice_days).toBe(14);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  });
}
