import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 8GD — "A Compliance Profile for One Position", on a phone, as a
 * training officer who also holds compliance.manage (handbook 02-training,
 * "Scoping a Compliance Profile by Position").
 *
 * Training Administration → Settings & Data → Compliance → Open compliance
 * settings → Profiles. The department already has Operational Life Members (life,
 * no positions, priority 10), which covers every life member. Add Profile
 * creates Life Members (Non-Operational): life ticked, the Non-Operational Life Member
 * position ticked under Applies to Members Holding a Position, one required
 * requirement, and priority 20 so it outranks the operational one for the
 * members who match both (`matching_profiles` tries the highest priority
 * first and `_find_matching_profile` takes only the first match; a profile
 * matches when its types match, or it lists none, and the member holds one
 * of its `role_ids` positions, or it lists none).
 *
 * Create Profile is asserted to POST /compliance/config/profiles with exactly
 * the form's body, carrying `role_ids: ['p-nonop']` (position ids, as
 * `_find_matching_profile` reads them). The page reads the config back and
 * the new card shows Types: life beside Positions: Non-Operational Life Member.
 * No other write is made, and every GET the signIn fixtures' catch-all
 * answers with `{}` is recorded and fails the capture. Every name is invented.
 */

const ID = '8gd-profile-by-position';
const NOW = zoned(zoneDay(0), 10, 0);
const STAMP = '2026-03-02T15:00:00Z';
const PERMISSIONS = [...TEST_USER.permissions, 'training.view', 'training.manage', 'compliance.manage'];

const REQUIREMENTS = [
  {
    id: 'r-hours',
    name: 'Annual Training Hours',
    requirement_type: 'hours',
    source: 'department',
    frequency: 'annual',
  },
  { id: 'r-scba', name: 'SCBA Fit Test', requirement_type: 'certification', source: 'department', frequency: 'annual' },
  {
    id: 'r-interior',
    name: 'Interior Attack Refresher',
    requirement_type: 'course',
    source: 'department',
    frequency: 'annual',
  },
  {
    id: 'r-bbp',
    name: 'Bloodborne Pathogens Refresher',
    requirement_type: 'course',
    source: 'state',
    frequency: 'annual',
  },
];

const POSITIONS = [
  { id: 'p-driver', name: 'Driver/Operator', slug: 'driver_operator', holders: 9 },
  { id: 'p-exterior', name: 'Exterior Firefighter', slug: 'exterior_firefighter', holders: 6 },
  { id: 'p-interior', name: 'Interior Firefighter', slug: 'interior_firefighter', holders: 21 },
  { id: 'p-nonop', name: 'Non-Operational Life Member', slug: 'non_operational_life_member', holders: 4 },
  { id: 'p-training', name: 'Training Officer', slug: 'training_officer', holders: 2 },
];

const OPERATIONAL = {
  id: 'pr-operational',
  configId: 'cfg-1',
  name: 'Operational Life Members',
  description: 'Life members who still respond',
  membershipTypes: ['life'],
  roleIds: [],
  requiredRequirementIds: ['r-hours', 'r-scba', 'r-interior', 'r-bbp'],
  optionalRequirementIds: [],
  adminHoursRequirements: [],
  eventCountRequirements: [],
  isActive: true,
  priority: 10,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const state = {
  config: {
    id: 'cfg-1',
    organizationId: 'org-demo',
    thresholdType: 'percentage',
    compliantThreshold: 90,
    atRiskThreshold: 75,
    gracePeriodDays: 0,
    includeCurrentMonth: true,
    countExcludedMonth: false,
    leaveMonthRule: 'full_month',
    autoReportFrequency: 'none',
    reportEmailRecipients: null,
    reportDayOfMonth: 1,
    notifyNonCompliantMembers: false,
    notifyDaysBeforeDeadline: null,
    profiles: [OPERATIONAL] as Record<string, unknown>[],
    createdAt: STAMP,
    updatedAt: STAMP,
  },
  posts: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const path = (url: string) => new URL(url).pathname.replace(/^\/api\/v1/, '');

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests**', (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/attention')) return json(route, { decides: false, pending: 0 });
    return json(route, { items: [], total: 0, skip: 0, limit: 1 });
  });
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));

  // The compliance settings page's own reads.
  await page.route('**/api/v1/compliance/config/requirements', (route) => json(route, { requirements: REQUIREMENTS }));
  await page.route('**/api/v1/compliance/config/positions', (route) => json(route, { positions: POSITIONS }));
  await page.route('**/api/v1/compliance/reports**', (route) => json(route, { reports: [], total: 0 }));
  await page.route('**/api/v1/admin-hours/categories**', (route) => json(route, []));
  await page.route('**/api/v1/events/visible-event-types', (route) =>
    json(route, { visible_event_types: ['training', 'meeting'], custom_event_categories: [] })
  );
  await page.route('**/api/v1/email-templates/member-email-policy', (route) =>
    json(route, { emails: [], can_edit: false })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/compliance/config',
    (route) => json(route, state.config)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/compliance/config/profiles',
    (route) => {
      const request = route.request();
      if (request.method() !== 'POST') return route.fallback();
      const sent = request.postDataJSON() as Record<string, unknown>;
      state.posts.push(sent);
      const created = {
        id: 'pr-nonop',
        configId: 'cfg-1',
        name: sent.name,
        description: sent.description,
        membershipTypes: sent.membership_types,
        roleIds: sent.role_ids,
        requiredRequirementIds: sent.required_requirement_ids,
        optionalRequirementIds: sent.optional_requirement_ids,
        compliantThresholdOverride: sent.compliant_threshold_override,
        atRiskThresholdOverride: sent.at_risk_threshold_override,
        adminHoursRequirements: sent.admin_hours_requirements,
        eventCountRequirements: sent.event_count_requirements,
        isActive: true,
        priority: sent.priority,
        createdAt: NOW.toISOString(),
        updatedAt: NOW.toISOString(),
      };
      // The service lists profiles in grading order: highest priority first.
      state.config = { ...state.config, profiles: [created, ...state.config.profiles] };
      return json(route, created);
    }
  );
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
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') state.writes.push(`${r.method()} ${path(r.url())}`);
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/training/admin?page=settings&tab=compliance-settings');

  const main = page.getByRole('main');
  const open = main.getByRole('link', { name: 'Open compliance settings' });
  await open.waitFor();
  await settle(page);

  const operational = main.getByRole('article', { name: 'Operational Life Members' });
  const name = main.getByLabel('Profile Name');
  const life = main.getByRole('button', { name: 'Life', exact: true });
  const positions = main.getByRole('group', { name: 'Applies to Members Holding a Position' });
  const nonOp = positions.getByRole('checkbox', { name: 'Non-Operational Life Member' });
  const required = main.getByText('Required Training Requirements', { exact: true });
  const bbp = required.locator('xpath=..').getByRole('checkbox', { name: /^Bloodborne Pathogens Refresher/ });
  const priority = main.getByLabel('Priority');

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(800);
      await centre(page, main.getByText(/Compliance profiles for particular membership types and positions/));
      await page.waitForTimeout(600);
    });

    await shot('open', async () => {
      await centre(page, open);
      await tap(page, open);
      await main.getByRole('heading', { name: 'Compliance Settings' }).waitFor();
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Profiles', exact: true }));
      await operational.waitFor();
      await settle(page);
      await expect(operational).toContainText('Types: Life');
      await expect(operational).not.toContainText('Positions:');
      await expect(operational).toContainText('Priority: 10');
    });

    await shot('add', async () => {
      await tap(page, main.getByRole('button', { name: 'Add Profile' }));
      await main.getByRole('heading', { name: 'New Profile' }).waitFor();
      await tap(page, name);
      await name.pressSequentially('Life Members (Non-Operational)', { delay: 30 });
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      await centre(page, life);
      await tap(page, life);
      await expect(life).toHaveClass(/bg-red-800/);
    });

    await shot('position', async () => {
      await centre(page, positions);
      await page.waitForTimeout(500);
      await tap(page, nonOp);
      await expect(nonOp).toBeChecked();
      await expect(positions.getByRole('checkbox', { checked: true })).toHaveCount(1);
    });

    await shot('empty', async () => {
      const hint = main.getByText(/^Leave empty to apply regardless of position\./);
      await centre(page, hint);
      await expect(hint).toContainText('a member must match both');
      await page.waitForTimeout(800);
    });

    await shot('required', async () => {
      await centre(page, required);
      await page.waitForTimeout(400);
      await tap(page, bbp);
      await expect(bbp).toBeChecked();
      await page.waitForTimeout(900);
    });

    await shot('priority', async () => {
      await centre(page, priority);
      await page.waitForTimeout(600);
      await tap(page, priority);
      // Select the 0 and type over it, as a person would: emptying the box
      // first leaves a 0 the controlled input will not let go of ("020").
      await priority.selectText();
      await priority.pressSequentially('20', { delay: 200 });
      await expect(priority).toHaveValue('20');
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      });
      // 20 ties nobody, so no tie warning.
      await expect(main.getByText(/also has priority/)).toHaveCount(0);
      await page.waitForTimeout(600);
    });

    await shot('create', async () => {
      const create = main.getByRole('button', { name: 'Create Profile' });
      await centre(page, create);
      await tap(page, create);
      await expect.poll(() => state.posts.length).toBe(1);
      expect(state.posts[0]).toEqual({
        name: 'Life Members (Non-Operational)',
        description: null,
        membership_types: ['life'],
        role_ids: ['p-nonop'],
        required_requirement_ids: ['r-bbp'],
        optional_requirement_ids: [],
        compliant_threshold_override: null,
        at_risk_threshold_override: null,
        admin_hours_requirements: [],
        event_count_requirements: [],
        priority: 20,
      });
      await page.getByText('Profile created').first().waitFor();
      const card = main.getByRole('article', { name: 'Life Members (Non-Operational)' });
      await card.waitFor();
      await expect(card).toContainText('Types: Life');
      await expect(card).toContainText('Positions: Non-Operational Life Member');
      await expect(card).toContainText('Priority: 20');
      await centre(page, card);
      await page.waitForTimeout(1000);
    });
  });

  expect(state.writes).toEqual(['POST /compliance/config/profiles']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
