import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Locator, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import {
  SCALE,
  SCREEN,
  VIDEO_ROOT,
  ZONE,
  centre,
  dayKey,
  prepare,
  recordShots,
  settle,
  tap,
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8GA — "Your Leave, Beside Your Hours", on a phone, as a member
 * (handbook 02-training, "Where leave shows beside training hours").
 *
 * My Training › Training Requirements for the fixtures' member, in mid
 * December. Two leaves are on record: a medical leave from September 8 to
 * November 30, which excuses training, and a personal leave in March that an
 * officer marked exempt, listed "(training requirements stay in force)". The
 * department's rule is the default, Full month: any day of leave excuses the
 * whole month.
 *
 * The Annual Training Hours card (36 hours a year) reads "Adjusted for 3
 * months on leave (originally 36 hrs, adjusted to 27 hrs for 9 active
 * months)"; Show monthly hours labels September to November "Leave", not
 * March, and October's 2 hours count toward the 30 on record. The quarterly
 * Duty Shifts card (2 shifts) has October and November of its quarter on
 * leave, so its target rounds down to zero: "Nothing owed (on leave)".
 *
 * Every card is the backend's own: leave_cards.py runs
 * TrainingService.evaluate_requirement_detail, as GET
 * /training/module-config/my-training does, with the excusing leave as the
 * WaiverPeriod the waiver service builds (the exempt one is skipped, as
 * there), and the mock serves its result. The page only reads; the capture
 * asserts it writes nothing. Every GET the signIn fixtures' catch-all answers
 * with `{}` is recorded and fails the capture. Every name is invented.
 */

const ID = '8ga-leave-beside-training-hours';
// Fixed rather than the render day: the leave must fall in the current
// quarter for the shifts target to reach zero.
const TODAY = new Date('2026-12-15T00:00:00Z');
const NOW = zoned(TODAY, 10, 0);
const YEAR = 2026;
const on = (month: number, day: number) => `${YEAR}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

const RULE = 'full_month';
const LEAVES = [
  { id: 'loa-medical', leave_type: 'medical', start: on(9, 8), end: on(11, 30), excuses_training: true },
  { id: 'loa-personal', leave_type: 'personal', start: on(3, 2), end: on(3, 27), excuses_training: false },
];
const REQUIREMENTS = [
  { id: 'req-hours', name: 'Annual Training Hours', type: 'hours', frequency: 'annual', required_hours: 36 },
  { id: 'req-shifts', name: 'Duty Shifts', type: 'shifts', frequency: 'quarterly', required_shifts: 2 },
];
const RECORDS = [
  { id: 'tr-pump', name: 'Pump Operations Drill', date: on(1, 14), hours: 4 },
  { id: 'tr-hazmat', name: 'Hazmat Awareness Refresher', date: on(3, 10), hours: 6 },
  { id: 'tr-ladder', name: 'Ground Ladder Evolutions', date: on(5, 12), hours: 4 },
  { id: 'tr-search', name: 'Primary and Secondary Search', date: on(6, 9), hours: 6 },
  { id: 'tr-extrication', name: 'Vehicle Extrication', date: on(8, 18), hours: 4 },
  { id: 'tr-ems', name: 'EMS Continuing Education', date: on(10, 13), hours: 2 },
  { id: 'tr-vent', name: 'Vertical Ventilation', date: on(12, 8), hours: 4 },
];
const SHIFT_DATES = [on(8, 2), on(8, 16), on(12, 6)];

interface Month {
  month: string;
  waived: boolean;
  [key: string]: unknown;
}
interface Detail {
  id: string;
  is_met: boolean;
  progress_percentage: number;
  monthly_hours: Month[] | null;
  monthly_counts: Month[] | null;
  [key: string]: unknown;
}

/** leave_cards.py: the cards as the backend grades them. */
function graded(): Detail[] {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'leave_cards.py');
  const args = {
    today: dayKey(TODAY),
    rule: RULE,
    requirements: REQUIREMENTS,
    records: RECORDS,
    shift_dates: SHIFT_DATES,
    leaves: LEAVES.map((l) => ({ start: l.start, end: l.end, excuses_training: l.excuses_training })),
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`leave_cards.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as Detail[];
}

const RESULTS = graded();
const byId = (id: string): Detail | Record<string, never> => RESULTS.find((r) => r.id === id) ?? {};

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: true,
  show_pipeline_progress: false,
  show_requirement_details: true,
  show_shift_reports: false,
  show_shift_stats: false,
  show_officer_narrative: false,
  show_performance_rating: false,
  show_areas_of_strength: false,
  show_areas_for_improvement: false,
  show_skills_observed: false,
  show_submission_history: false,
  allow_member_report_export: false,
  report_review_required: false,
  report_review_role: '',
  rating_label: '',
  rating_scale_type: '',
};

const TRAINING_RECORDS = RECORDS.map((r) => ({
  id: r.id,
  course_name: r.name,
  training_type: 'continuing_education',
  status: 'completed',
  completion_date: r.date,
  hours_completed: r.hours,
  expiration_date: null,
  voided_at: null,
  void_reason: null,
})).reverse();

const myTraining = () => {
  // The endpoint's own arithmetic: met over graded, and the mean progress.
  const met = RESULTS.filter((r) => r.is_met).length;
  const pct = RESULTS.reduce((sum, r) => sum + r.progress_percentage, 0);
  const hours = RECORDS.reduce((sum, r) => sum + r.hours, 0);
  return {
    visibility: VISIBILITY,
    training_records: TRAINING_RECORDS,
    hours_summary: {
      total_records: RECORDS.length,
      total_hours: hours,
      hours_this_month: 4,
      completed_courses: RECORDS.length,
      year_to_date_courses: RECORDS.length,
      year_to_date_hours: hours,
      year: YEAR,
    },
    requirements_summary: {
      total_requirements: RESULTS.length,
      met_requirements: met,
      avg_compliance: Math.round((pct / RESULTS.length) * 10) / 10,
    },
    requirements_detail: RESULTS,
    optional_requirements_detail: [],
    // _member_leaves: newest first.
    leaves_of_absence: LEAVES.map((l) => ({
      id: l.id,
      leave_type: l.leave_type,
      start_date: l.start,
      end_date: l.end,
      excuses_training: l.excuses_training,
    })),
    leave_month_rule: RULE,
    certifications: [],
  };
};

const state = { writes: [] as string[], unmocked: new Set<string>() };

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mock(page: Page) {
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, { configured: true, enabled_modules: ['training'], module_settings: {} })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/module-config/my-training**', (route) => json(route, myTraining()));
  await page.route('**/api/v1/training/waivers/requests/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/cohorts/mine', (route) => json(route, []));
  await page.route('**/api/v1/training/shift-evaluations/mine', (route) => json(route, []));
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
    if (r.url().includes('/api/v1/') && r.method() !== 'GET') {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
    }
  });
  // The fixtures' catch-all answers `{}`; a GET answered that way is one this
  // capture forgot to mock.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const text = await res.text().catch(() => '');
    if (text.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  // The narration's figures, as the backend grades them.
  const hoursCard = byId('req-hours');
  expect(hoursCard).toMatchObject({
    required_hours: 27,
    original_required_hours: 36,
    completed_hours: 30,
    is_met: true,
    excused: false,
    leave_months: 3,
    waiver_months: 0,
    active_months: 9,
  });
  const leaveMonths = (d: Detail | Record<string, never>, key: 'monthly_hours' | 'monthly_counts') =>
    ((d[key] as Month[] | null | undefined) ?? []).filter((m) => m.waived).map((m) => m.month);
  expect(leaveMonths(hoursCard, 'monthly_hours')).toEqual([on(9, 1), on(10, 1), on(11, 1)].map((d) => d.slice(0, 7)));
  expect(byId('req-shifts')).toMatchObject({
    required_hours: 0,
    original_required_hours: 2,
    is_met: true,
    excused: false,
    leave_months: 2,
  });
  expect(leaveMonths(byId('req-shifts'), 'monthly_counts')).toEqual(['2026-10', '2026-11']);

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['training.view'] });
  await mock(page);
  await page.goto('/training/my-training');

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Training Requirements' });
  await heading.waitFor();
  await settle(page);
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(main.getByRole('heading', { name: 'My Training', level: 1 })).toBeInViewport();

  // A card's title is its first line.
  const card = (name: string): Locator =>
    main.locator('div.card').filter({ has: page.locator('p.font-medium', { hasText: new RegExp(`^${name}`) }) });
  const hours = card('Annual Training Hours');
  const shifts = card('Duty Shifts');
  const leaveBox = main.getByText('Leaves of absence', { exact: true }).locator('..');
  const medical = leaveBox.getByRole('listitem').filter({ hasText: /^medical: / });
  const personal = leaveBox.getByRole('listitem').filter({ hasText: /^personal: / });

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
      await centre(page, heading);
      await page.waitForTimeout(800);
    });

    await shot('rule', async () => {
      await centre(page, leaveBox);
      await expect(medical).toHaveText('medical: Sep 8, 2026 – Nov 30, 2026');
      await expect(
        leaveBox.getByText('Training done during leave still counts. Any day of leave excuses the whole month.', {
          exact: true,
        })
      ).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('exempt', async () => {
      await expect(personal).toHaveText('personal: Mar 2, 2026 – Mar 27, 2026 (training requirements stay in force)');
      await page.waitForTimeout(1000);
    });

    await shot('note', async () => {
      const note = hours.getByText(/^Adjusted for /);
      await centre(page, hours);
      await expect(note).toHaveText(
        'Adjusted for 3 months on leave (originally 36 hrs, adjusted to 27 hrs for 9 active months)'
      );
      await expect(hours.getByText('30/27 hrs total', { exact: true })).toBeVisible();
      await expect(hours.getByText('Complete', { exact: true })).toBeVisible();
      await page.waitForTimeout(800);
    });

    await shot('months', async () => {
      await tap(page, hours.getByRole('button', { name: 'Show monthly hours' }));
      const months = hours.getByRole('listitem');
      await expect(months.filter({ hasText: /^Leave/ })).toHaveCount(3);
      await expect(hours.getByRole('listitem', { name: `Oct ${YEAR}: leave, 2 hours` })).toBeVisible();
      await expect(hours.getByRole('listitem', { name: `Mar ${YEAR}: 6 hours` })).toBeVisible();
      await centre(page, hours.getByRole('list'));
      await page.waitForTimeout(1000);
    });

    await shot('nothing', async () => {
      await centre(page, shifts);
      await expect(shifts.getByText('Nothing owed (on leave)', { exact: true })).toBeVisible();
      await expect(shifts.getByText(/^Adjusted for /)).toHaveText(
        'Adjusted for 2 months on leave (originally 2 shifts, so nothing is owed for this period)'
      );
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
