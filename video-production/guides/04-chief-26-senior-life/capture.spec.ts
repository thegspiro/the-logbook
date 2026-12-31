import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 9 — "Set What Senior and Life Take", on a landscape
 * tablet.
 *
 * Members Admin › Settings › Membership Tiers with the four shipped tiers.
 * Senior is given 150 calls beside its ten years, all needed, and is confirmed
 * by an officer; the PUT is asserted. On Tier Confirmations Taylor Quinn, who
 * meets it, is confirmed (asserted), and Pat Delgado's Not now is opened and
 * cancelled. Every name and figure is invented; dates follow the render day.
 */

const SCREEN = { width: 1180, height: 820 };
const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const day = (offset: number) => zoneDay(offset).toISOString().slice(0, 10);
const tier = (id: string, name: string, years_required: number, sort_order: number, extra = {}) => ({
  id,
  name,
  years_required,
  sort_order,
  benefits: { voting_eligible: sort_order > 0, can_hold_office: sort_order > 0 },
  ...extra,
});
let config: Record<string, unknown> & { tiers: Record<string, unknown>[] } = {
  auto_advance: true,
  rejoin_service_credit: 'continue',
  tiers: [
    tier('probationary', 'Probationary', 0, 0),
    tier('active', 'Active Member', 1, 1),
    tier('senior', 'Senior Member', 10, 2, { ranks_as: 'regular' }),
    tier('life', 'Life Member', 20, 3, { requires_confirmation: true }),
  ],
};
const COUNTS = { probationary: 4, active: 19, senior: 9, life: 6 };
const waiting = (user_id: string, name: string, number: string, years: number, calls: number) => ({
  user_id,
  name,
  membership_number: number,
  current_tier: 'Active Member',
  tier_id: 'senior',
  tier_name: 'Senior Member',
  years_required: 10,
  credited_years: years,
  hours_required: null,
  calls_required: 150,
  criteria_match: 'all',
  credited_hours: null,
  credited_calls: calls,
  hire_date: day(-Math.round(years * 365.25)),
  deferral: null,
});
let members = [waiting('u-taylor', 'Taylor Quinn', '118', 12, 204), waiting('u-pat', 'Pat Delgado', '124', 10.5, 161)];
const confirmed: unknown[] = [];

async function mock(page: Page) {
  await page.route('**/api/v1/users/membership-tiers/config**', (route) => {
    if (route.request().method() !== 'GET') config = route.request().postDataJSON() as typeof config;
    return json(route, { ...config, member_counts: COUNTS });
  });
  await page.route('**/api/v1/users/membership-tiers/advancements**', (route) =>
    json(route, { as_of: day(0), has_confirmed_tier: true, members })
  );
  await page.route('**/api/v1/users/u-taylor/tier-advancement', (route) => {
    confirmed.push(route.request().postDataJSON());
    members = members.filter((m) => m.user_id !== 'u-taylor');
    return json(route, {});
  });
}

/** An in-app navigation, as a link makes; page.goto would reload the app and flash its loading screen. */
async function goInApp(page: Page, path: string) {
  await page.evaluate((to) => {
    window.history.pushState({}, '', to);
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, path);
  await settle(page);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-26-senior-life', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, {
    permissions: [
      ...TEST_USER.permissions,
      'members.view',
      'members.manage',
      'settings.manage',
      'finance.manage',
      'elections.manage',
    ],
  });
  await mock(page);
  await page.goto('/members/admin/settings/tiers');

  const main = page.getByRole('main');
  const name = main.locator('#name-senior');
  const years = main.locator('#years-senior');
  const row = name.locator('xpath=ancestor::div[contains(@class, "rounded-lg")][1]');
  await name.waitFor();
  await settle(page);

  await recordShots(page, '04-chief-26-senior-life', async (shot) => {
    await shot('open', async () => {
      await page.waitForTimeout(3000);
      await centre(page, name);
    });

    await shot('years', async () => {
      await expect(years).toHaveValue('10');
      await centre(page, years);
      await page.waitForTimeout(2000);
      await tap(page, row.getByRole('button', { name: 'Show details' }));
      await main.locator('#calls_required-senior').waitFor();
      await settle(page);
    });

    await shot('criteria', async () => {
      const calls = main.locator('#calls_required-senior');
      await centre(page, calls);
      await page.waitForTimeout(1800);
      await tap(page, calls);
      await calls.pressSequentially('150', { delay: 200 });
      await expect(row.getByText('Reached with 10 years of service and 150 calls.')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    await shot('match', async () => {
      const match = main.locator('#criteria-match-senior');
      await choose(page, match, 'any');
      await expect(row.getByText('Reached with 10 years of service or 150 calls.')).toBeVisible();
      await page.waitForTimeout(1800);
      await choose(page, match, 'all');
      await expect(row.getByText('Reached with 10 years of service and 150 calls.')).toBeVisible();
      await page.waitForTimeout(1200);
    });

    await shot('officer', async () => {
      const box = row.getByRole('checkbox', { name: /^An officer confirms each member/ });
      await tap(page, box);
      await expect(box).toBeChecked();
      await page.waitForTimeout(2500);
      await tap(page, main.getByRole('button', { name: 'Save tiers' }));
      await expect(main.getByRole('button', { name: 'Save tiers' })).toBeHidden();
      expect(config.tiers.find((t) => t.id === 'senior')).toMatchObject({
        years_required: 10,
        calls_required: 150,
        criteria_match: 'all',
        requires_confirmation: true,
      });
    });

    await shot('waiting', async () => {
      await goInApp(page, '/members/admin/advancements');
      const confirm = main.getByRole('button', { name: 'Confirm Senior Member for Taylor Quinn' });
      await confirm.waitFor();
      await expect(
        main.getByText('12 of 10 years · 204 of 150 calls (all are needed)', { exact: false })
      ).toBeVisible();
      await page.waitForTimeout(3500);
      await tap(page, confirm);
      await page.getByRole('dialog', { name: 'Confirm Senior Member for Taylor Quinn' }).waitFor();
    });

    await shot('confirm', async () => {
      const dialog = page.getByRole('dialog', { name: 'Confirm Senior Member for Taylor Quinn' });
      const granted = dialog.getByLabel(/^Date granted/);
      await tap(page, granted);
      await granted.fill(day(-2));
      await page.waitForTimeout(2200);
      await tap(page, dialog.getByRole('button', { name: 'Confirm Senior Member' }));
      await expect(page.getByText('Taylor Quinn is now Senior Member.')).toBeVisible();
      expect(confirmed).toEqual([{ tier_id: 'senior', granted_on: day(-2) }]);
    });

    await shot('later', async () => {
      await tap(page, main.getByRole('button', { name: 'Not now for Pat Delgado' }));
      const dialog = page.getByRole('dialog', { name: 'Set Pat Delgado aside' });
      await dialog.waitFor();
      await page.waitForTimeout(3000);
      await tap(page, dialog.getByRole('button', { name: 'Cancel' }));
      await dialog.waitFor({ state: 'hidden' });
    });

    await shot('outro', async () => {
      await settle(page);
    });
  });
});
