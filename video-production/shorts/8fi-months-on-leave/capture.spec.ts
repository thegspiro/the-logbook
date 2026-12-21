import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  offCamera,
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
 * Short 8FI — "How Months on Leave Count", on a phone (handbook 02-training,
 * "Months on leave — the department rule").
 *
 * A training officer (the fixtures' Alex Tester, training.manage and
 * compliance.manage) opens Dana Whitlock's Training History. Her medical
 * leave ran February 1 to May 14 of this year; her Annual Training Hours
 * requirement is 36 hours, and she has 26 on record, 2 of them from March,
 * while she was on leave. Under Full month (default), May's fourteen days
 * excuse all of May: the card reads "Adjusted for 4 months on leave
 * (originally 36 hrs, adjusted to 24 hrs for 8 active months)", and Show
 * monthly hours labels February to May "Leave".
 *
 * Compliance Settings → Thresholds → Months on leave: 15-day rule: half is
 * chosen and Save Configuration is asserted to PUT /compliance/config with
 * leave_month_rule "half". Back on her record, May is owed again (14 days is
 * under 15): 3 months on leave, 27 hours for 9 active months, one short.
 *
 * Every requirement figure is the backend's own: leave_requirement.py runs
 * TrainingService.evaluate_requirement_detail, as the members/{id}/requirements
 * endpoint does, once per rule, and the mock serves the result for the rule
 * the department has saved. Every name is invented.
 */

const ID = '8fi-months-on-leave';
const TODAY = zoneDay(0);
const NOW = zoned(TODAY, 10, 0);
const YEAR = Number(dayKey(TODAY).slice(0, 4));
const STAMP = `${YEAR}-01-05T15:00:00Z`;
const on = (month: number, day: number) => `${YEAR}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

// Every record and the whole leave lie in this calendar year, before today;
// the narration's 24 and 27 hours are this year's annual window.
if (dayKey(TODAY) <= on(11, 17)) throw new Error('render 8FI after November 17, when every record is in the past');

const DANA = { id: 'u-dana', first: 'Dana', last: 'Whitlock' };
const LEAVE = { id: 'loa-dana', start: on(2, 1), end: on(5, 14) };
const REQUIREMENT = { id: 'req-hours', name: 'Annual Training Hours', required_hours: 36 };
const RECORDS = [
  { id: 'tr-pump', name: 'Pump Operations Drill', date: on(1, 14), hours: 4 },
  { id: 'tr-hazmat', name: 'Hazmat Awareness Refresher', date: on(3, 10), hours: 2 },
  { id: 'tr-ladder', name: 'Ground Ladder Evolutions', date: on(6, 9), hours: 6 },
  { id: 'tr-search', name: 'Primary and Secondary Search', date: on(8, 18), hours: 6 },
  { id: 'tr-ems', name: 'EMS Continuing Education', date: on(10, 13), hours: 6 },
  { id: 'tr-vent', name: 'Vertical Ventilation', date: on(11, 17), hours: 2 },
];

type Rule = 'full_month' | 'proportional' | 'half';
interface Detail {
  required_hours: number;
  original_required_hours: number;
  completed_hours: number;
  is_met: boolean;
  progress_percentage: number;
  leave_months: number;
  active_months: number;
  monthly_hours: { month: string; hours: number; waived: boolean; waived_share: number }[];
  [key: string]: unknown;
}

/** leave_requirement.py: the requirement as graded under each rule. */
function graded(): Record<Rule, Detail> {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'leave_requirement.py');
  const args = {
    today: dayKey(TODAY),
    requirement: REQUIREMENT,
    records: RECORDS,
    leave: { start: LEAVE.start, end: LEAVE.end },
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`leave_requirement.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Record<Rule, Detail>;
}

const RESULTS = graded();

const state = {
  rule: 'full_month' as Rule,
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
    profiles: [],
    createdAt: STAMP,
    updatedAt: STAMP,
  } as Record<string, unknown>,
  puts: [] as Record<string, unknown>[],
  unmocked: new Set<string>(),
};

const memberRequirements = () => {
  const detail = { ...RESULTS[state.rule], credited_seat_label: null };
  return {
    user_id: DANA.id,
    as_of: dayKey(TODAY),
    standing: null,
    standing_label: null,
    leave_month_rule: state.rule,
    requirements_summary: {
      total_requirements: 1,
      met_requirements: detail.is_met ? 1 : 0,
      avg_compliance: detail.progress_percentage,
    },
    requirements_detail: [detail],
    optional_requirements_detail: [],
    leaves_of_absence: [
      { id: LEAVE.id, leave_type: 'medical', start_date: LEAVE.start, end_date: LEAVE.end, excuses_training: true },
    ],
  };
};

const RECORD_ROWS = RECORDS.map((r) => ({
  id: r.id,
  organization_id: 'org-demo',
  user_id: DANA.id,
  course_name: r.name,
  training_type: 'continuing_education',
  status: 'completed',
  completion_date: r.date,
  hours_completed: r.hours,
  credit_hours: null,
  expiration_date: null,
  certification_number: null,
  source: 'logbook',
  source_label: 'The Logbook',
  voided_at: null,
  void_reason: null,
  created_at: `${r.date}T15:00:00Z`,
  updated_at: `${r.date}T15:00:00Z`,
}));

const DANA_USER = {
  id: DANA.id,
  organization_id: 'org-demo',
  username: 'dana.whitlock',
  email: 'dana.whitlock@example.org',
  first_name: DANA.first,
  last_name: DANA.last,
  full_name: `${DANA.first} ${DANA.last}`,
  membership_number: '127',
  rank: 'firefighter',
  status: 'active',
  roles: [],
  positions: [],
  created_at: STAMP,
};

const REQUIREMENTS = [
  { id: REQUIREMENT.id, name: REQUIREMENT.name, requirement_type: 'hours', source: 'department', frequency: 'annual' },
];
const POSITIONS = [
  { id: 'p-chief', name: 'Fire Chief', slug: 'fire_chief', holders: 1, offices: ['chief'] },
  { id: 'p-training', name: 'Training Officer', slug: 'training_officer', holders: 2, offices: ['training_officer'] },
  { id: 'p-interior', name: 'Interior Firefighter', slug: 'interior_firefighter', holders: 18 },
];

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
  await page.route(`**/api/v1/users/${DANA.id}/with-roles`, (route) => json(route, DANA_USER));
  await page.route(`**/api/v1/training/module-config/members/${DANA.id}/requirements`, (route) =>
    json(route, memberRequirements())
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/records',
    (route) => {
      const url = new URL(route.request().url());
      return json(route, Number(url.searchParams.get('skip') ?? '0') > 0 ? [] : RECORD_ROWS);
    }
  );
  await page.route('**/api/v1/compliance/config/requirements', (route) => json(route, { requirements: REQUIREMENTS }));
  await page.route('**/api/v1/compliance/config/positions', (route) => json(route, { positions: POSITIONS }));
  await page.route('**/api/v1/compliance/reports**', (route) => json(route, { reports: [], total: 0 }));
  await page.route('**/api/v1/compliance/config', async (route) => {
    if (route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.puts.push(body);
      state.rule = body.leave_month_rule as Rule;
      state.config = { ...state.config, leaveMonthRule: body.leave_month_rule, updatedAt: NOW.toISOString() };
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

  // The narration's figures, as the backend grades them.
  expect(RESULTS.full_month).toMatchObject({
    required_hours: 24,
    original_required_hours: 36,
    completed_hours: 26,
    is_met: true,
    leave_months: 4,
    active_months: 8,
  });
  expect(RESULTS.half).toMatchObject({ required_hours: 27, is_met: false, leave_months: 3, active_months: 9 });
  const may = (rule: Rule) => RESULTS[rule].monthly_hours.find((m) => m.month === on(5, 1).slice(0, 7));
  expect(may('full_month')?.waived).toBe(true);
  expect(may('half')?.waived).toBe(false);

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['training.view', 'training.manage', 'compliance.manage'] });
  await mock(page);
  await page.goto(`/members/${DANA.id}/training`);

  const main = page.getByRole('main');
  await main.getByRole('heading', { name: 'Training History' }).waitFor();
  const section = main.getByRole('region', { name: 'Requirements' });
  const leaveBox = section.getByText('Leave of absence', { exact: true });
  await leaveBox.waitFor();
  await settle(page);
  const note = section.getByText(/^Adjusted for /);

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await centre(page, leaveBox);
      await expect(section.getByText(/^medical: /)).toBeVisible();
      await expect(section.getByText('Any day of leave excuses the whole month.', { exact: false })).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('default', async () => {
      await centre(page, note);
      await expect(note).toHaveText(
        'Adjusted for 4 months on leave (originally 36 hrs, adjusted to 24 hrs for 8 active months)'
      );
      await expect(section.getByText('Complete', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('months', async () => {
      await tap(page, section.getByRole('button', { name: 'Show monthly hours' }));
      const months = section.getByRole('listitem');
      await expect(months.filter({ hasText: /^Leave/ })).toHaveCount(4);
      await centre(page, section.getByRole('listitem', { name: new RegExp(`^Mar ${YEAR}: leave, 2 hours`) }));
      await page.waitForTimeout(800);
    });

    await shot('settings', async () => {
      const legend = main.getByText('Months on leave', { exact: true });
      // The page load's blank boot screen stays off camera.
      await offCamera(async () => {
        await page.goto('/training/compliance-config?tab=thresholds');
        await legend.waitFor();
        await settle(page);
      });
      await page.waitForTimeout(600);
      await centre(page, legend);
      await expect(main.getByRole('radio', { name: /^Full month \(default\)/ })).toBeChecked();
    });

    await shot('half', async () => {
      const half = main.getByRole('radio', { name: /^15-day rule: half/ });
      await centre(page, half);
      await tap(page, half);
      await expect(half).toBeChecked();
      await page.waitForTimeout(600);
    });

    await shot('save', async () => {
      const save = main.getByRole('button', { name: 'Save Configuration' });
      await centre(page, save);
      await tap(page, save);
      await expect.poll(() => state.puts.length).toBe(1);
      expect(state.puts[0]).toMatchObject({ leave_month_rule: 'half', include_current_month: true });
      await expect(page.getByText('Configuration saved')).toBeVisible();
      await page.waitForTimeout(1000);
    });

    await shot('after', async () => {
      await offCamera(async () => {
        await page.goBack();
        await main.getByRole('heading', { name: 'Training History' }).waitFor();
        await expect(
          section.getByText('15 or more days of leave excuses half the month', { exact: false })
        ).toBeVisible();
        await settle(page);
      });
      await centre(page, note);
      await expect(note).toHaveText(
        'Adjusted for 3 months on leave (originally 36 hrs, adjusted to 27 hrs for 9 active months)'
      );
      await expect(section.getByText('Complete', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(800);
    });

    await shot('close', async () => {
      await page.waitForTimeout(600);
    });
  });

  expect([...state.unmocked]).toEqual([]);
});
