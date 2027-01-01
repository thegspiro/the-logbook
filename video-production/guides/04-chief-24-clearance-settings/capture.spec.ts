import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';

/**
 * Fire Chief guide, Chapter 9 — "Decide Who Is Cleared to Staff", on a
 * landscape tablet.
 *
 * Members Admin › Settings › Clearance to Staff, as a Chief who confirms
 * clearance, on a department that has changed nothing: every lapse off, new
 * probationary members starting not cleared, no program chosen. The capture
 * turns certifications on, picks CPR, sets 60 and 14 days, ticks Recruit
 * School and lets a member out of compliance keep training seats. Each write
 * is asserted. Every name is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const json = (route: Route, body: unknown) =>
  route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

const CPR = 'rq-cpr';
const requirement = (id: string, name: string) => ({
  id,
  name,
  requirement_type: 'certification',
  frequency: 'biannual',
  source: 'department',
  active: true,
  applies_to_all: true,
});

const state = {
  lapses: {
    minimum_notice_days: 30,
    automatic_return: false,
    certification: { enabled: false, warn_days: 90, grace_days: 0, requirement_ids: [] as string[] },
    training: { enabled: false, warn_days: 30, grace_days: 30, requirement_ids: [] as string[] },
    activity: { enabled: false, warn_days: 30, grace_days: 30, requirement_ids: [] as string[] },
    physical: { enabled: false, warn_days: 90 },
    meetings: { enabled: false, min_pct: 50, months: 12, grace_days: 30 },
    dues: { enabled: false, warn_days: 7, grace_days: 60 },
  },
  clearance: [] as Record<string, unknown>[],
};

async function mock(page: Page) {
  await page.route('**/api/v1/organization/settings/clearance-lapses', (route) => {
    if (route.request().method() === 'PATCH') state.lapses = route.request().postDataJSON() as typeof state.lapses;
    return json(route, state.lapses);
  });
  await page.route('**/api/v1/organization/settings/clearance', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.clearance.push(body);
    return json(route, body);
  });
  await page.route('**/api/v1/training/requirements?**', (route) =>
    json(route, [
      requirement(CPR, 'CPR and AED'),
      requirement('rq-emt', 'EMT'),
      requirement('rq-evoc', 'Emergency Vehicle Operator'),
    ])
  );
  await page.route('**/api/v1/training/programs/programs?*', (route) =>
    json(route, [
      { id: 'pg-recruit', name: 'Recruit School', active: true },
      { id: 'pg-driver', name: 'Driver Training', active: true },
    ])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-24-clearance-settings', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, {
    permissions: [
      ...TEST_USER.permissions,
      'members.view',
      'members.manage',
      'members.confirm_clearance',
      'settings.manage',
    ],
  });
  await mock(page);
  await page.goto('/members/admin/settings/clearance');

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'What counts against clearance' });
  const cards = main.getByRole('region', { name: 'A certification expires' });
  const around = main.getByRole('region', { name: 'Before and after' });
  await cards.waitFor();
  await settle(page);

  const type = async (label: string, value: string) => {
    const box = cards.getByLabel(label);
    await tap(page, box);
    await box.press('ControlOrMeta+a');
    await box.pressSequentially(value, { delay: 160 });
  };

  await recordShots(page, '04-chief-24-clearance-settings', async (shot) => {
    await shot('open', async () => {
      await page.waitForTimeout(2500);
      await centre(page, heading);
      await page.waitForTimeout(1500);
    });

    await shot('lapses', async () => {
      const on = cards.getByRole('switch', { name: 'A certification expires' });
      await expect(on).not.toBeChecked();
      await centre(page, on);
      await page.waitForTimeout(3500);
      await tap(page, on);
      const cpr = cards.getByRole('checkbox', { name: 'CPR and AED' });
      await cpr.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, cpr);
      await expect.poll(() => state.lapses.certification.requirement_ids).toEqual([CPR]);
    });

    await shot('timing', async () => {
      await centre(page, cards.getByLabel('Warn the member'));
      await type('Warn the member', '60');
      await page.waitForTimeout(1200);
      await type('Grace period', '14');
      await expect
        .poll(() => state.lapses.certification)
        .toEqual({ enabled: true, warn_days: 60, grace_days: 14, requirement_ids: [CPR] });
      await page.waitForTimeout(800);
    });

    await shot('notice', async () => {
      await centre(page, around.getByLabel('Shortest notice anyone gets'));
      await page.waitForTimeout(2000);
    });

    await shot('back', async () => {
      const automatic = around.getByRole('switch', { name: 'Clear a member as soon as everything is fixed' });
      await centre(page, automatic);
      await expect(automatic).not.toBeChecked();
      await page.waitForTimeout(2000);
    });

    await shot('training', async () => {
      const start = main.getByRole('switch', { name: 'New probationary members start not cleared' });
      await centre(page, start);
      await expect(start).toBeChecked();
      await page.waitForTimeout(2200);
      await tap(page, main.getByRole('checkbox', { name: 'Recruit School' }));
      await expect.poll(() => state.clearance.at(-1)?.clearing_program_ids).toEqual(['pg-recruit']);
      await page.waitForTimeout(600);
    });

    await shot('stops', async () => {
      await centre(page, main.getByRole('heading', { name: 'What a member who is not cleared cannot do' }));
      await page.waitForTimeout(2500);
      const seats = main.getByRole('switch', { name: 'Out of compliance: Stop training seats' });
      await centre(page, seats);
      await expect(seats).toBeChecked();
      await page.waitForTimeout(4500);
      await tap(page, seats);
      await expect(seats).not.toBeChecked();
      await expect
        .poll(
          () =>
            (state.clearance.at(-1)?.stops as Record<string, Record<string, boolean>> | undefined)?.out_of_compliance
        )
        .toEqual({ training_seats: false, events: false, reimbursements: false, store_orders: false });
    });

    await shot('later', async () => {
      await centre(
        page,
        main.getByRole('switch', { name: 'On a leave of absence: Stop shift sign-up during the leave' })
      );
      await page.waitForTimeout(2500);
    });

    await shot('outro', async () => {
      await centre(page, heading);
      await settle(page);
    });
  });
});
