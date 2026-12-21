import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, SCREEN, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 8CT — "Training Done This Month, With the Month Left Out", on a phone,
 * in Compliance Settings → Thresholds.
 *
 * The department already stops compliance at the end of last month ("Count
 * the current (in-progress) month" is unticked). Below it, Training done in an
 * excluded month starts on the default, Waits until the month closes; Counts
 * now is chosen and Save Configuration is asserted to PUT /compliance/config
 * with count_excluded_month true and include_current_month still false.
 *
 * The narration follows counted_through and credit_window in
 * backend/app/services/training_compliance.py: with the month waiting, every
 * kind of credit stops at the end of last month; with Counts now it counts
 * through today and only the deadline (the as-of date) moves back; nothing
 * dated after today ever counts. Every name is invented.
 */

const ID = '8ct-excluded-month-training';
const NOW = zoned(zoneDay(0), 10, 0);
const STAMP = '2026-01-05T15:00:00Z';

const REQUIREMENTS = [
  {
    id: 'r-hours',
    name: 'Annual Training Hours',
    requirement_type: 'hours',
    source: 'department',
    frequency: 'annual',
  },
  {
    id: 'r-cpr',
    name: 'CPR / BLS Provider',
    requirement_type: 'certification',
    source: 'department',
    frequency: 'biannual',
  },
  {
    id: 'r-drill',
    name: 'Monthly Company Drill',
    requirement_type: 'shifts',
    source: 'department',
    frequency: 'monthly',
  },
];

const POSITIONS = [
  { id: 'p-chief', name: 'Fire Chief', slug: 'fire_chief', holders: 1, offices: ['chief'] },
  { id: 'p-training', name: 'Training Officer', slug: 'training_officer', holders: 2, offices: ['training_officer'] },
  { id: 'p-interior', name: 'Interior Firefighter', slug: 'interior_firefighter', holders: 18 },
];

const state = {
  config: {
    id: 'cfg-1',
    organizationId: 'org-demo',
    thresholdType: 'percentage',
    compliantThreshold: 90,
    atRiskThreshold: 75,
    gracePeriodDays: 0,
    includeCurrentMonth: false,
    countExcludedMonth: false,
    leaveMonthRule: 'full_month',
    autoReportFrequency: 'none',
    reportEmailRecipients: null,
    reportDayOfMonth: 1,
    notifyNonCompliantMembers: false,
    notifyDaysBeforeDeadline: null,
    profiles: [],
    createdAt: STAMP,
    updatedAt: STAMP,
  } as Record<string, unknown>,
  puts: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  // Compliance settings read the event types for event attendance
  // requirements (#5474), which this short does not show.
  await page.route('**/api/v1/events/visible-event-types', (route) =>
    json(route, {
      visible_event_types: [],
      custom_event_categories: [],
      visible_custom_categories: [],
      membership_types: [],
    })
  );
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/compliance/config/requirements', (route) => json(route, { requirements: REQUIREMENTS }));
  await page.route('**/api/v1/compliance/config/positions', (route) => json(route, { positions: POSITIONS }));
  await page.route('**/api/v1/compliance/reports**', (route) => json(route, { reports: [], total: 0 }));
  await page.route('**/api/v1/compliance/config', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.puts.push(body);
      state.config = {
        ...state.config,
        includeCurrentMonth: body.include_current_month,
        countExcludedMonth: body.count_excluded_month,
        updatedAt: NOW.toISOString(),
      };
    }
    return json(route, state.config);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${ID}`, async ({ page }) => {
  test.setTimeout(300_000);
  page.setDefaultTimeout(15_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['training.view', 'training.manage', 'compliance.manage'] });
  await mock(page);
  await page.goto('/training/compliance-config?tab=thresholds');

  const main = page.getByRole('main');
  const current = main.getByRole('checkbox', {
    name: 'Count the current (in-progress) month in compliance calculations',
  });
  await current.waitFor();
  await settle(page);
  await expect(current).not.toBeChecked();

  const excluded = main.getByRole('group', { name: 'Training done in an excluded month' });
  const wait = excluded.getByRole('radio', { name: /^Waits until the month closes \(default\)/ });
  const now = excluded.getByRole('radio', { name: /^Counts now/ });
  const period = main.getByText('Evaluation Period', { exact: true });

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await centre(page, period);
      await expect(main.getByText(/Calculations stop at the end of last month/)).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('choice', async () => {
      await centre(page, excluded);
      await expect(wait).toBeChecked();
      await expect(now).not.toBeChecked();
      await page.waitForTimeout(800);
    });

    await shot('wait', async () => {
      await expect(
        excluded.getByText(
          'Nothing dated after the end of last month counts yet. This month’s training, shifts, sessions and tests start counting when the month is over.'
        )
      ).toBeVisible();
      await page.waitForTimeout(1000);
    });

    await shot('counts', async () => {
      await tap(page, now);
      await expect(now).toBeChecked();
      await expect(
        excluded.getByText(
          'Training, shifts, sessions and tests dated this month count as soon as they are recorded. Only the deadline moves back to the end of last month.'
        )
      ).toBeVisible();
    });

    await shot('future', async () => {
      const hint = excluded.getByText(
        'Applies whenever the current month is left out, by the setting above or by a single requirement. Anything dated after today never counts.'
      );
      await centre(page, hint);
      await page.waitForTimeout(800);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save Configuration' });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toMatchObject({
        include_current_month: false,
        count_excluded_month: true,
        leave_month_rule: 'full_month',
      });
      await expect(page.getByText('Configuration saved')).toBeVisible();
      await page.waitForTimeout(1200);
      // The saved config is read back; the choice it shows is the stored one.
      await centre(page, excluded);
      await expect(now).toBeChecked();
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
