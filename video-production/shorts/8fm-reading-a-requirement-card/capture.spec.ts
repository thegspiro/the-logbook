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
  zoned,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8FM — "Reading a Requirement Card", on a phone, as a member (handbook
 * 02-training, "How a requirement card reads").
 *
 * My Training › Training Requirements for the fixtures' member: an annual
 * 72-hour requirement with 62 hours on record by mid-September, which leads
 * with "6.9/6 hrs/mo avg" (62 hours over the nine months so far; 72 over the
 * twelve months of the year) and reads "62/72 hrs total" beneath it, unmet,
 * because the total decides; then three certification requirements, one in
 * each state the card names: Expired (with the date it lapsed and "Expired —
 * Renew ASAP"), Not recorded, and On file (Expires …); then the Optional
 * group, with a courses requirement reading "Not required for compliance".
 *
 * Every card is the backend's own: requirement_cards.py runs
 * TrainingService.evaluate_requirement_detail, as GET
 * /training/module-config/my-training does, and the mock serves its result.
 * The summary's met count and average are the endpoint's own arithmetic
 * (tally_standing, the mean of progress_percentage over the graded ones).
 *
 * The date is fixed, not the render day: being ahead of pace and still short
 * of the total needs a month before December. The page only reads; the
 * capture asserts it writes nothing. Every GET the signIn fixtures'
 * catch-all answers with `{}` is recorded and fails the capture. Every name
 * is invented.
 */

const ID = '8fm-reading-a-requirement-card';
const TODAY = new Date('2026-09-15T00:00:00Z');
const NOW = zoned(TODAY, 10, 0);
const YEAR = 2026;

const REQUIREMENTS = [
  { id: 'req-hours', name: 'Annual Minimum Training Hours', type: 'hours', frequency: 'annual', required_hours: 72 },
  { id: 'req-emt', name: 'EMT Certification', type: 'certification', frequency: 'biannual', courses: ['course-emt'] },
  { id: 'req-cpr', name: 'CPR / BLS Provider', type: 'certification', frequency: 'biannual', courses: ['course-cpr'] },
  {
    id: 'req-hazmat',
    name: 'Hazmat Operations',
    type: 'certification',
    frequency: 'one_time',
    courses: ['course-hazmat'],
  },
];
const OPTIONAL = [
  { id: 'req-rope', name: 'Rope Rescue Awareness', type: 'courses', frequency: 'one_time', courses: ['course-rope'] },
];
const DRILLS = [
  ['Pump Operations Drill', 1, 14, 8],
  ['Ventilation Drill', 2, 11, 6],
  ['Live Fire Training', 3, 18, 10],
  ['Vehicle Extrication', 4, 15, 7],
  ['Search and Rescue Drill', 5, 13, 6],
  ['Ladder Operations', 6, 10, 8],
  ['Hose Advancement Drill', 7, 15, 5],
  ['Water Supply Drill', 8, 12, 7],
  ['Forcible Entry Drill', 9, 9, 5],
] as const;
const on = (month: number, day: number) => `${YEAR}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
const RECORDS = [
  ...DRILLS.map(([name, month, day, hours], i) => ({ id: `tr-${i + 1}`, name, date: on(month, day), hours })),
  {
    id: 'tr-emt',
    name: 'EMT Certification',
    course_id: 'course-emt',
    date: '2025-06-30',
    hours: 0,
    expires: '2027-06-30',
  },
  {
    id: 'tr-cpr',
    name: 'CPR / BLS Provider',
    course_id: 'course-cpr',
    date: '2024-08-31',
    hours: 0,
    expires: '2026-08-31',
  },
];
const CATALOG = {
  'course-emt': 'EMT Certification',
  'course-cpr': 'CPR / BLS Provider',
  'course-hazmat': 'Hazmat Operations',
  'course-rope': 'Rope Rescue Awareness',
};

interface Detail {
  id: string;
  is_met: boolean;
  progress_percentage: number;
  [key: string]: unknown;
}

/** requirement_cards.py: the cards as the backend grades them. */
function graded(): { required: Detail[]; optional: Detail[] } {
  const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
  const script = join(VIDEO_ROOT, 'shorts', ID, 'requirement_cards.py');
  const args = {
    today: dayKey(TODAY),
    requirements: REQUIREMENTS,
    optional: OPTIONAL,
    records: RECORDS,
    catalog: CATALOG,
  };
  const run = spawnSync(python, ['-I', script, JSON.stringify(args)], { encoding: 'utf8', timeout: 120_000 });
  if (run.status !== 0) throw new Error(`requirement_cards.py did not run: ${run.stderr}`);
  return JSON.parse(run.stdout) as { required: Detail[]; optional: Detail[] };
}

const RESULTS = graded();
const byId = (id: string) => RESULTS.required.find((r) => r.id === id) ?? {};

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
  training_type: 'expires' in r ? 'certification' : 'continuing_education',
  status: 'completed',
  completion_date: r.date,
  hours_completed: r.hours,
  expiration_date: 'expires' in r ? r.expires : null,
  voided_at: null,
  void_reason: null,
})).reverse();

const daysTo = (d: string) => Math.round((Date.parse(`${d}T00:00:00Z`) - TODAY.getTime()) / 86_400_000);

const myTraining = () => {
  const met = RESULTS.required.filter((r) => r.is_met).length;
  const pct = RESULTS.required.reduce((sum, r) => sum + r.progress_percentage, 0);
  const hours = DRILLS.reduce((sum, d) => sum + d[3], 0);
  return {
    visibility: VISIBILITY,
    training_records: TRAINING_RECORDS,
    hours_summary: {
      total_records: RECORDS.length,
      total_hours: hours,
      hours_this_month: 5,
      completed_courses: RECORDS.length,
      year_to_date_courses: DRILLS.length,
      year_to_date_hours: hours,
      year: YEAR,
    },
    requirements_summary: {
      total_requirements: RESULTS.required.length,
      met_requirements: met,
      avg_compliance: Math.round((pct / RESULTS.required.length) * 10) / 10,
    },
    requirements_detail: RESULTS.required,
    optional_requirements_detail: RESULTS.optional,
    leaves_of_absence: [],
    leave_month_rule: 'full_month',
    certifications: [
      {
        id: 'tr-emt',
        course_name: 'EMT Certification',
        expiration_date: '2027-06-30',
        is_expired: false,
        days_until_expiry: daysTo('2027-06-30'),
      },
      {
        id: 'tr-cpr',
        course_name: 'CPR / BLS Provider',
        expiration_date: '2026-08-31',
        is_expired: true,
        days_until_expiry: daysTo('2026-08-31'),
      },
    ],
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
  expect(byId('req-hours')).toMatchObject({
    required_hours: 72,
    completed_hours: 62,
    is_met: false,
    monthly_average: 6.89,
    monthly_needed: 6,
  });
  expect(byId('req-emt')).toMatchObject({ is_met: true, expiry_date: '2027-06-30' });
  expect(byId('req-cpr')).toMatchObject({ is_met: false, cert_expired: true, expiry_date: '2026-08-31' });
  expect(byId('req-hazmat')).toMatchObject({ is_met: false, cert_expired: false, expiry_date: null });
  expect(RESULTS.optional).toHaveLength(1);
  expect(RESULTS.optional[0]).toMatchObject({ is_met: false });

  await prepare(page);
  await page.clock.setFixedTime(NOW);
  await signIn(page, { permissions: ['training.view'] });
  await mock(page);
  await page.goto('/training/my-training');

  const main = page.getByRole('main');
  const heading = main.getByRole('heading', { name: 'Training Requirements' });
  await heading.waitFor();
  await settle(page);
  // Open on the page's title, then move down to the requirements.
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(main.getByRole('heading', { name: 'My Training', level: 1 })).toBeInViewport();

  // A card's title is its first line; an Optional badge sits inside it.
  const card = (name: string): Locator =>
    main.locator('div.card').filter({ has: page.locator('p.font-medium', { hasText: new RegExp(`^${name}`) }) });
  const hours = card('Annual Minimum Training Hours');
  const emt = card('EMT Certification');
  const cpr = card('CPR / BLS Provider');
  const hazmat = card('Hazmat Operations');
  const optionalHeading = main.getByRole('heading', { name: 'Optional', exact: true });
  const rope = card('Rope Rescue Awareness');

  await recordShots(page, ID, async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1500);
      await centre(page, heading);
      await page.waitForTimeout(800);
    });

    await shot('average', async () => {
      await expect(hours.getByText('6.9/6 hrs/mo avg', { exact: true })).toBeVisible();
      await centre(page, hours);
      await page.waitForTimeout(1200);
    });

    await shot('total', async () => {
      await expect(hours.getByText('62/72 hrs total', { exact: true })).toBeVisible();
      await expect(hours.getByText('Complete', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(1200);
    });

    await shot('expired', async () => {
      await expect(cpr.getByText('Expired', { exact: true })).toBeVisible();
      await expect(cpr.getByText('(Aug 31, 2026)', { exact: true })).toBeVisible();
      await expect(cpr.getByText('Expired — Renew ASAP', { exact: true })).toBeVisible();
      await centre(page, cpr);
      await page.waitForTimeout(1200);
    });

    await shot('missing', async () => {
      await expect(hazmat.getByText('Not recorded', { exact: true })).toHaveCount(2);
      await centre(page, hazmat);
      await page.waitForTimeout(1200);
    });

    await shot('onfile', async () => {
      await expect(emt.getByText('On file', { exact: true })).toBeVisible();
      await expect(emt.getByText('(Expires Jun 30, 2027)', { exact: true })).toBeVisible();
      await expect(emt.getByText('Complete', { exact: true })).toBeVisible();
      await centre(page, emt);
      await page.waitForTimeout(1200);
    });

    await shot('optional', async () => {
      await expect(
        main.getByText('Your department lists these for you. They do not count toward your compliance.', {
          exact: true,
        })
      ).toBeVisible();
      await expect(rope.getByText('Optional', { exact: true })).toBeVisible();
      await expect(rope.getByText('Not required for compliance', { exact: true })).toBeVisible();
      await centre(page, optionalHeading);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.writes).toEqual([]);
  expect([...state.unmocked]).toEqual([]);
});
