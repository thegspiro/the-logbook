import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  bottomMost,
  centre,
  prepare,
  recordShots,
  settle,
  tap,
  zoned,
} from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../../guides/15-skills-01-sheet/skills';

/**
 * Short 8GR — "Require Events, Then See Who Came", on a phone, as a
 * compliance officer (compliance.manage, reports.view) — handbook
 * 08-admin-reports, "Event Attendance Requirements".
 *
 * Compliance settings (/training/compliance-config) → Profiles. The gear
 * (title "Edit") on Active Firefighters opens Edit Profile; under Required
 * Event Attendance, Add event attendance requirement adds one with the
 * editor's defaults (`newEventCountRequirement`: 1 event, Per year, January 1,
 * Scale by the time left in the period, no reminders). It is named Community
 * outreach, set to 3 events, and Public Education is ticked under Events that
 * count. Update Profile is asserted to PUT /compliance/config/profiles/<id>
 * with exactly the form's body; the page reads the config back and the card
 * shows "Community outreach: 3 events / year".
 *
 * Then More → Reports (under Administration in the menu; the page is loaded
 * once before recording so the bundler is not waited on during the shot), and
 * Event Attendance Requirements' Generate Report is asserted to POST
 * /reports/generate with this year's range (the This Year preset). The report
 * (`_generate_event_requirements`: one row per member, requirement and
 * period, status labels from EVENT_COUNT_STATUS_LABELS) lists four members.
 * Nothing is stored by the requirement — `EventCountRequirementService`
 * counts the check-ins already made — so the year's earlier check-ins count
 * the day it is saved. One member joined in July and owes 2, as
 * `prorated_target` gives with half the year left (3 × 184/365, rounded up).
 *
 * The only writes are the PUT and the report request, and every GET that
 * reaches the fixtures' catch-all (`{}`) fails the capture. Every name and
 * event is invented.
 */

const ID = '8gr-event-attendance-requirements';
// The scene is pinned to the day it was filmed rather than read from the
// clock: the counted events are fixed autumn dates and the narration calls
// them earlier check-ins, which a rebuild before October would contradict.
const TODAY = new Date('2026-12-21T00:00:00Z');
const NOW = zoned(TODAY, 10, 0);
const YEAR = TODAY.getUTCFullYear();
const STAMP = '2026-03-02T15:00:00Z';
const PERMISSIONS = [
  ...TEST_USER.permissions,
  'training.view',
  'training.manage',
  'compliance.view',
  'compliance.manage',
  'reports.view',
];

const REQUIREMENTS = [
  {
    id: 'r-hours',
    name: 'Annual Training Hours',
    requirement_type: 'hours',
    source: 'department',
    frequency: 'annual',
  },
  { id: 'r-scba', name: 'SCBA Fit Test', requirement_type: 'certification', source: 'department', frequency: 'annual' },
];

const POSITIONS = [
  { id: 'p-driver', name: 'Driver/Operator', slug: 'driver_operator', holders: 9 },
  { id: 'p-interior', name: 'Interior Firefighter', slug: 'interior_firefighter', holders: 21 },
];

const PROFILE_ID = 'pr-active';
const ACTIVE = {
  id: PROFILE_ID,
  configId: 'cfg-1',
  name: 'Active Firefighters',
  description: null,
  membershipTypes: ['active', 'probationary'],
  roleIds: [],
  requiredRequirementIds: ['r-hours', 'r-scba'],
  optionalRequirementIds: [],
  compliantThresholdOverride: null,
  atRiskThresholdOverride: null,
  adminHoursRequirements: [],
  eventCountRequirements: [],
  isActive: true,
  priority: 10,
  createdAt: STAMP,
  updatedAt: STAMP,
};

const OUTREACH = {
  name: 'Community outreach',
  event_types: ['public_education'],
  custom_categories: [],
  required_count: 3,
  period: 'year',
  period_start_month: 1,
  period_start_day: 1,
  proration: 'time_left',
  proration_percent: null,
  quarterly_reminders: false,
};

const day = (month: number, d: number) => `${YEAR}-${String(month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const EVENTS = {
  school: { event_id: 'evt-school', title: 'Fire Prevention Week School Visit', date: day(10, 8) },
  open: { event_id: 'evt-open', title: 'Station 1 Open House', date: day(5, 17) },
  alarms: { event_id: 'evt-alarms', title: 'Smoke Alarm Install Day', date: day(8, 23) },
  fair: { event_id: 'evt-fair', title: 'County Fair Safety Booth', date: day(7, 26) },
};

type Counted = (typeof EVENTS)[keyof typeof EVENTS];
const entry = (
  userId: string,
  name: string,
  target: number,
  events: Counted[],
  status: 'met' | 'in_progress',
  label: string
) => ({
  requirement_id: 'ecr-outreach',
  requirement_name: OUTREACH.name,
  profile_name: ACTIVE.name,
  user_id: userId,
  member_name: name,
  period_start: day(1, 1),
  period_end: day(12, 31),
  required_count: 3,
  target,
  prorated: target < 3,
  attended_count: events.length,
  status,
  status_label: label,
  events,
  events_text: events.map((e) => e.title).join('; '),
});

const REPORT = {
  report_type: 'event_requirements',
  generated_at: NOW.toISOString(),
  period_start: day(1, 1),
  period_end: day(12, 31),
  summary: { requirements: 1, members: 4, met: 2, not_met: 0 },
  entries: [
    entry('u-brooks', 'Avery Brooks', 3, [EVENTS.open, EVENTS.alarms, EVENTS.school], 'met', 'Met'),
    entry('u-okafor', 'Sam Okafor', 2, [EVENTS.fair, EVENTS.school], 'met', 'Met'),
    entry('u-reyes', 'Jordan Reyes', 3, [EVENTS.open, EVENTS.school], 'in_progress', 'In progress'),
    entry('u-whitfield', 'Dana Whitfield', 3, [EVENTS.alarms], 'in_progress', 'In progress'),
  ],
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
    profiles: [ACTIVE] as Record<string, unknown>[],
    createdAt: STAMP,
    updatedAt: STAMP,
  },
  puts: [] as Record<string, unknown>[],
  generated: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const path = (url: string) => new URL(url).pathname.replace(/^\/api\/v1/, '');

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, { ...TEST_USER, timezone: ZONE, permissions: PERMISSIONS })
  );
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['training', 'reports'], module_settings: {} })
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
    json(route, {
      visible_event_types: ['training', 'public_education', 'business_meeting'],
      custom_event_categories: [],
    })
  );
  await page.route('**/api/v1/email-templates/member-email-policy', (route) =>
    json(route, { emails: [], can_edit: false })
  );
  await page.route(
    (url) => url.pathname === '/api/v1/compliance/config',
    (route) => json(route, state.config)
  );
  await page.route(
    (url) => url.pathname === `/api/v1/compliance/config/profiles/${PROFILE_ID}`,
    (route) => {
      const request = route.request();
      if (request.method() !== 'PUT') return route.fallback();
      const sent = request.postDataJSON() as Record<string, unknown>;
      state.puts.push(sent);
      const items = (sent.event_count_requirements as Record<string, unknown>[]).map((r) => ({
        ...r,
        id: 'ecr-outreach',
      }));
      const updated = { ...ACTIVE, eventCountRequirements: items, updatedAt: NOW.toISOString() };
      state.config = { ...state.config, profiles: [updated] };
      return json(route, updated);
    }
  );

  // Reports.
  await page.route('**/api/v1/reports/available', (route) =>
    json(route, {
      available_reports: [
        ['member_roster', 'Member Roster', 'member'],
        ['training_summary', 'Training & Program Progress Summary', 'training'],
        ['event_attendance', 'Event Attendance', 'event'],
        ['event_requirements', 'Event Attendance Requirements', 'compliance'],
        ['certification_expiration', 'Certification Expiration', 'compliance'],
      ].map(([id = '', title = '', category = '']) => ({ id, title, description: title, category, available: true })),
    })
  );
  await page.route('**/api/v1/reports/google-sheets/status', (route) => json(route, { available: false }));
  await page.route('**/api/v1/reports/generate', (route) => {
    state.generated.push(route.request().postDataJSON() as Record<string, unknown>);
    return json(route, REPORT);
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
  const main = page.getByRole('main');
  // Load Reports once before recording, so the dev server has compiled it and
  // opening it from the menu on camera is not a wait for the bundler.
  await page.goto('/reports');
  await main.getByRole('heading', { name: 'Event Attendance Requirements', exact: true }).waitFor();
  await settle(page);
  await page.goto('/training/compliance-config');

  const profilesTab = main.getByRole('tab', { name: 'Profiles', exact: true });
  await main.getByRole('heading', { name: 'Compliance Settings' }).waitFor();
  await tap(page, profilesTab);
  const card = main.getByRole('article', { name: 'Active Firefighters' });
  await card.waitFor();
  await expect(card).not.toContainText('Required Event Attendance');
  await settle(page);

  const attendance = main.getByText('Required Event Attendance', { exact: true });
  const add = main.getByRole('button', { name: 'Add event attendance requirement' });
  const name = main.locator('#event-count-0-name');
  const count = main.locator('#event-count-0-count');
  const period = main.locator('#event-count-0-period');
  const month = main.locator('#event-count-0-month');
  const kinds = main.getByRole('group', { name: 'Events that count' });
  const publicEd = kinds.getByRole('checkbox', { name: 'Public Education' });
  const blur = () =>
    page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await centre(page, card);
      await page.waitForTimeout(1200);
    });

    await shot('edit', async () => {
      await tap(page, card.getByRole('button', { name: 'Edit', exact: true }));
      await main.getByRole('heading', { name: 'Edit Profile' }).waitFor();
      await expect(main.getByLabel('Profile Name')).toHaveValue('Active Firefighters');
      await page.waitForTimeout(1000);
      await centre(page, attendance);
      await page.waitForTimeout(500);
      await tap(page, add);
      await name.waitFor();
      await expect(count).toHaveValue('1');
      await expect(period.locator('option:checked')).toHaveText('Per year');
      await centre(page, name);
    });

    await shot('fill', async () => {
      await tap(page, name);
      await name.pressSequentially('Community outreach', { delay: 30 });
      await tap(page, count);
      await count.selectText();
      await count.pressSequentially('3', { delay: 150 });
      await expect(count).toHaveValue('3');
      await blur();
      await expect(month.locator('option:checked')).toHaveText('January');
      await expect(main.getByRole('combobox', { name: 'Day of the month periods start on' })).toHaveValue('1');
      await page.waitForTimeout(600);
    });

    await shot('count', async () => {
      await centre(page, kinds);
      await page.waitForTimeout(500);
      await tap(page, publicEd);
      await expect(publicEd).toBeChecked();
      await expect(kinds.getByRole('checkbox', { checked: true })).toHaveCount(1);
      await page.waitForTimeout(600);
    });

    await shot('save', async () => {
      const update = main.getByRole('button', { name: 'Update Profile' });
      await centre(page, update);
      await tap(page, update);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toEqual({
        name: 'Active Firefighters',
        description: null,
        membership_types: ['active', 'probationary'],
        role_ids: [],
        required_requirement_ids: ['r-hours', 'r-scba'],
        optional_requirement_ids: [],
        compliant_threshold_override: null,
        at_risk_threshold_override: null,
        admin_hours_requirements: [],
        event_count_requirements: [OUTREACH],
        priority: 10,
      });
      await page.getByText('Profile updated').first().waitFor();
      const tag = card.getByText('Community outreach: 3 events / year', { exact: true });
      await tag.waitFor();
      await expect(card).not.toContainText('quarterly reminders');
      await centre(page, card);
      await page.waitForTimeout(800);
    });

    const dialog = page.getByRole('dialog');
    await shot('report', async () => {
      await tap(page, await bottomMost(page.getByRole('button', { name: /^More: open full navigation menu/ })));
      const nav = page.getByRole('navigation', { name: 'Side navigation' });
      await nav.waitFor();
      await page.waitForTimeout(400);
      await tap(page, menuEntry(nav, { name: 'Reports', exact: true }));
      await page.waitForURL('**/reports');
      const reportCard = main
        .getByRole('heading', { name: 'Event Attendance Requirements', exact: true })
        .locator('..');
      await reportCard.waitFor();
      await page.waitForTimeout(300);
    });

    await shot('generate', async () => {
      const reportCard = main
        .getByRole('heading', { name: 'Event Attendance Requirements', exact: true })
        .locator('..');
      await centre(page, reportCard);
      await tap(page, reportCard.getByRole('button', { name: 'Generate Report' }));
      await expect(dialog.getByRole('heading', { name: 'Event Attendance Requirements', exact: true })).toBeVisible();
      expect(state.generated).toEqual([
        { report_type: 'event_requirements', start_date: day(1, 1), end_date: day(12, 31) },
      ]);
      await page.waitForTimeout(300);
    });

    await shot('rows', async () => {
      const first = dialog.getByRole('row').filter({ hasText: 'Avery Brooks' });
      await expect(first).toContainText('3 of 3');
      await expect(first).toContainText('Met');
      const okafor = dialog.getByRole('row').filter({ hasText: 'Sam Okafor' });
      await expect(okafor).toContainText('2 of 2');
      await centre(page, okafor);
      await page.waitForTimeout(1800);
      const reyes = dialog.getByRole('row').filter({ hasText: 'Jordan Reyes' });
      await expect(reyes).toContainText('2 of 3');
      await expect(reyes).toContainText('In progress');
      await centre(page, reyes);
      await page.waitForTimeout(1200);
    });
  });

  expect(state.writes).toEqual([`PUT /compliance/config/profiles/${PROFILE_ID}`, 'POST /reports/generate']);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
