import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap } from '../../lib/recorder';
import { json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../15-skills-01-sheet/skills';

/**
 * Training Officer Part 2, Chapter 3 — "Defining Compliance", on a landscape
 * tablet.
 *
 * A compliance officer clears "Count the current (in-progress) month", reads
 * the three Months on leave rules, and saves (the PUT is asserted to carry
 * include_current_month false and the full-month rule). On Profiles they edit
 * "Riding Life Members": tick the Interior Firefighter position, set a
 * priority that ties "Active Firefighter" (the warning is asserted), mark
 * Driver Training optional, and save (the profile PUT is asserted). Every name
 * is invented.
 */

const SCREEN = { width: 1180, height: 820 };

const REQUIREMENTS = [
  {
    id: 'r-hazmat',
    name: 'Annual Hazmat Refresher',
    requirement_type: 'certification',
    source: 'state',
    frequency: 'annual',
  },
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
  { id: 'r-driver', name: 'Driver Training', requirement_type: 'course', source: 'department', frequency: 'annual' },
  {
    id: 'r-apparatus',
    name: 'Apparatus Familiarization',
    requirement_type: 'hours',
    source: 'department',
    frequency: 'monthly',
  },
];

const POSITIONS = [
  { id: 'p-interior', name: 'Interior Firefighter', slug: 'interior_firefighter' },
  { id: 'p-driver', name: 'Driver/Operator', slug: 'driver_operator' },
  { id: 'p-nonop', name: 'Non-Operational', slug: 'non_operational' },
  { id: 'p-emt', name: 'EMT', slug: 'emt' },
];

function profile(id: string, name: string, extra: Record<string, unknown>) {
  return {
    id,
    configId: 'cfg-1',
    name,
    description: '',
    membershipTypes: [],
    roleIds: [],
    requiredRequirementIds: ['r-hazmat', 'r-hours', 'r-cpr'],
    optionalRequirementIds: [],
    adminHoursRequirements: [],
    isActive: true,
    priority: 0,
    createdAt: '2026-01-05T15:00:00Z',
    updatedAt: '2026-01-05T15:00:00Z',
    ...extra,
  };
}

const state = {
  config: {
    id: 'cfg-1',
    organizationId: 'org-demo',
    thresholdType: 'percentage',
    compliantThreshold: 90,
    atRiskThreshold: 75,
    gracePeriodDays: 30,
    includeCurrentMonth: true,
    leaveMonthRule: 'full_month',
    autoReportFrequency: 'none',
    reportEmailRecipients: null,
    reportDayOfMonth: 1,
    notifyNonCompliantMembers: false,
    notifyDaysBeforeDeadline: null,
    profiles: [
      profile('pr-active', 'Active Firefighter', { membershipTypes: ['active'], priority: 10 }),
      profile('pr-life', 'Riding Life Members', {
        description: 'Life members who still respond',
        membershipTypes: ['life'],
        priority: 5,
        createdAt: '2026-06-01T15:00:00Z',
        updatedAt: '2026-06-01T15:00:00Z',
      }),
    ],
    createdAt: '2026-01-05T15:00:00Z',
    updatedAt: '2026-01-05T15:00:00Z',
  } as Record<string, unknown>,
  configPuts: [] as Record<string, unknown>[],
  profilePuts: [] as Record<string, unknown>[],
};

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/compliance/config/requirements', (route) => json(route, { requirements: REQUIREMENTS }));
  await page.route('**/api/v1/compliance/config/positions', (route) => json(route, { positions: POSITIONS }));
  await page.route('**/api/v1/compliance/reports**', (route) => json(route, { reports: [], total: 0 }));
  await page.route('**/api/v1/compliance/config/profiles/*', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.profilePuts.push(body);
    return json(route, { ...profile('pr-life', String(body.name), {}), priority: body.priority });
  });
  await page.route('**/api/v1/compliance/config', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.configPuts.push(body);
      state.config = {
        ...state.config,
        includeCurrentMonth: body.include_current_month,
        leaveMonthRule: body.leave_month_rule,
      };
    }
    return json(route, state.config);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 16-compliance-02-configure', async ({ page }) => {
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await prepare(page);
  await signIn(page, { permissions: ['training.view', 'training.manage', 'compliance.manage'] });
  await mock(page);
  await page.goto('/training/compliance-config?tab=thresholds');

  const main = page.getByRole('main');
  const current = main.getByRole('checkbox', {
    name: 'Count the current (in-progress) month in compliance calculations',
  });
  await current.waitFor();
  await settle(page);
  const leave = main.getByRole('group', { name: 'Months on leave' });
  const life = main.getByRole('article', { name: 'Riding Life Members' });

  await recordShots(page, '16-compliance-02-configure', async (shot) => {
    await shot('what', async () => {
      await page.waitForTimeout(800);
    });
    await shot('where', async () => {
      await page.waitForTimeout(1000);
    });
    await shot('period', async () => {
      await centre(page, current);
    });
    await shot('uncheck', async () => {
      await tap(page, current);
      await expect(current).not.toBeChecked();
      await main.getByText(/Calculations stop at the end of last month/).waitFor();
    });
    await shot('override', async () => {
      await page.waitForTimeout(800);
    });
    await shot('leave', async () => {
      await centre(page, leave);
    });
    await shot('rules', async () => {
      await centre(page, leave.getByText('15-day rule: proportional'));
      await page.waitForTimeout(1500);
      await centre(page, leave.getByText('15-day rule: half'));
    });
    await shot('everywhere', async () => {
      const save = main.getByRole('button', { name: 'Save Configuration' });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.configPuts.length).toBe(1);
      expect(state.configPuts[0]).toMatchObject({ include_current_month: false, leave_month_rule: 'full_month' });
    });
    await shot('calendar', async () => {
      await page.waitForTimeout(800);
    });
    await shot('profiles', async () => {
      await tap(page, main.getByRole('button', { name: 'Profiles' }));
      await life.waitFor();
      await settle(page);
      await centre(page, life);
      await tap(page, life.getByRole('button', { name: 'Edit' }));
      await main.getByRole('heading', { name: 'Edit Profile' }).waitFor();
      await settle(page);
    });
    await shot('position', async () => {
      const positions = main.getByRole('group', { name: 'Applies to Members Holding a Position' });
      await centre(page, positions);
      const interior = positions.getByRole('checkbox', { name: 'Interior Firefighter' });
      await tap(page, interior);
      await expect(interior).toBeChecked();
    });
    await shot('priority', async () => {
      const priority = main.getByLabel('Priority');
      await centre(page, priority);
      await tap(page, priority);
      await priority.fill('');
      await priority.pressSequentially('10', { delay: 200 });
      const warning = main.getByText(/also has priority 10/);
      await warning.waitFor();
      await expect(warning).toContainText("'Active Firefighter'");
    });
    await shot('optional', async () => {
      const optional = main.getByText('Optional Requirements', { exact: true });
      await centre(page, optional);
      const driver = optional.locator('xpath=..').getByRole('checkbox', { name: /Driver Training/ });
      await tap(page, driver);
      await expect(driver).toBeChecked();
    });
    await shot('save', async () => {
      const save = main.getByRole('button', { name: /^(Update|Save) Profile$/ });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.profilePuts.length).toBe(1);
      expect(state.profilePuts[0]).toMatchObject({
        role_ids: ['p-interior'],
        optional_requirement_ids: ['r-driver'],
        priority: 10,
      });
      await page.getByText('Profile updated').first().waitFor();
    });
  });
});
