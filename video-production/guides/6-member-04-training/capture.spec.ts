import { expect, test, type Page, type Route } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, dayKey, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { menuEntry } from '../../lib/sideMenu';

/**
 * Member Guide, Chapter 4 — "Training & Certifications", on a landscape tablet.
 *
 * Serves one member's training record: hours, three required items (an hours
 * requirement adjusted for leave, a certification on file and one expired),
 * an optional item, four certifications in each state the page colours, and a
 * program enrollment. Submitting outside training is remembered, so My Training
 * shows the pending submission afterwards. Every response is snake_case, as
 * the training schemas are. The browser clock is fixed at 10 AM on the render
 * day, and every date is relative to it.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 10, 0);
const DAY = 86_400_000;
const inDays = (n: number) => dayKey(new Date(zoneDay(0).getTime() + n * DAY));
const YEAR = Number(dayKey(zoneDay(0)).slice(0, 4));
const DAYS_TO_YEAR_END = Math.round((Date.UTC(YEAR, 11, 31) - zoneDay(0).getTime()) / DAY);

const VISIBILITY = {
  show_training_history: true,
  show_training_hours: true,
  show_certification_status: true,
  show_pipeline_progress: true,
  show_requirement_details: true,
  show_shift_reports: false,
  show_shift_stats: false,
  show_officer_narrative: false,
  show_performance_rating: false,
  show_areas_of_strength: false,
  show_areas_for_improvement: false,
  show_skills_observed: false,
  show_submission_history: true,
  allow_member_report_export: false,
  report_review_required: false,
  report_review_role: '',
  rating_label: '',
  rating_scale_type: '',
};

const requirement = (over: Record<string, unknown>) => ({
  description: null,
  frequency: 'annual',
  training_type: null,
  required_hours: null,
  original_required_hours: null,
  completed_hours: null,
  progress_percentage: 0,
  is_met: false,
  due_date: `${YEAR}-12-31`,
  days_until_due: DAYS_TO_YEAR_END,
  catch_up_deadline: null,
  next_window_opens: null,
  waived_months: 0,
  leave_months: 0,
  waiver_months: 0,
  active_months: 12,
  cert_expired: false,
  expiry_date: null,
  certification_status_hidden: false,
  blocks_activity: false,
  not_applicable: false,
  excused: false,
  window_months: null,
  monthly_hours: [],
  monthly_average: null,
  monthly_needed: null,
  monthly_counts: [],
  course_checklist: [],
  ...over,
});

const REQUIREMENTS = [
  requirement({
    id: 'req-hours',
    name: 'Annual Training Hours',
    requirement_type: 'hours',
    required_hours: 54,
    original_required_hours: 72,
    completed_hours: 49,
    progress_percentage: 91,
    waived_months: 3,
    leave_months: 3,
    active_months: 9,
    monthly_average: 5.4,
    monthly_needed: 6,
  }),
  requirement({
    id: 'req-emt',
    name: 'EMT-Basic',
    requirement_type: 'certification',
    progress_percentage: 100,
    is_met: true,
    expiry_date: inDays(420),
  }),
  requirement({
    id: 'req-hazmat',
    name: 'Hazmat Operations',
    requirement_type: 'certification',
    cert_expired: true,
    expiry_date: inDays(-12),
  }),
];

const OPTIONAL = [requirement({ id: 'req-rope', name: 'Rope Rescue Awareness', requirement_type: 'certification' })];

const CERTIFICATIONS = [
  {
    id: 'c-emt',
    course_name: 'EMT-Basic',
    certification_number: 'E-204118',
    expiration_date: inDays(420),
    is_expired: false,
    days_until_expiry: 420,
  },
  {
    id: 'c-cpr',
    course_name: 'CPR / BLS Provider',
    certification_number: null,
    expiration_date: inDays(30),
    is_expired: false,
    days_until_expiry: 30,
  },
  {
    id: 'c-hazmat',
    course_name: 'Hazmat Operations',
    certification_number: null,
    expiration_date: inDays(-12),
    is_expired: true,
    days_until_expiry: -12,
  },
  {
    id: 'c-ff2',
    course_name: 'Firefighter II',
    certification_number: 'FF2-88213',
    expiration_date: inDays(900),
    is_expired: false,
    days_until_expiry: 900,
  },
];

const RECORDS = [
  ['Ladder Operations Drill', 'skills_practice', -9, 2.5],
  ['Hose Advancement Drill', 'skills_practice', -16, 2.5],
  ['Hazmat Refresher (online)', 'refresher', -30, 4],
  ['Vehicle Extrication', 'skills_practice', -44, 3],
  ['Monthly EMS Continuing Education', 'continuing_education', -58, 2],
].map(([name, type, offset, hours], i) => ({
  id: `rec-${i}`,
  course_name: name,
  training_type: type,
  completion_date: inDays(offset as number),
  hours_completed: hours,
  status: 'completed',
  voided_at: null,
  void_reason: null,
}));

const ENROLLMENTS = [
  {
    id: 'enr-1',
    program_name: 'Firefighter I Pipeline',
    status: 'active',
    progress_percentage: 62,
    enrolled_at: `${inDays(-120)}T12:00:00Z`,
    target_completion_date: inDays(110),
    requirements: [
      { id: 'pr-1', requirement_name: 'Firefighter I written exam', status: 'completed', progress_percentage: 100 },
      { id: 'pr-2', requirement_name: 'Live-fire training', status: 'in_progress', progress_percentage: 50 },
      { id: 'pr-3', requirement_name: 'Ride-along shifts', status: 'in_progress', progress_percentage: 40 },
    ],
  },
];

const COURSES = [
  ['EMT-Basic', 'EMT-B', 'certification', 120, 24],
  ['CPR / BLS Provider', 'BLS', 'certification', 4, 24],
  ['Hazmat Operations', 'HMO', 'certification', 16, 36],
  ['Firefighter II', 'FF2', 'certification', 80, null],
  ['Vehicle Extrication', 'VEX', 'skills_practice', 3, null],
  ['Rope Rescue Awareness', 'RRA', 'specialty', 8, 36],
].map(([name, code, type, hours, months], i) => ({
  id: `course-${i}`,
  name,
  code,
  description: null,
  training_type: type,
  grants_qualification: type === 'certification' ? name : null,
  active: true,
  duration_hours: hours,
  credit_hours: hours,
  expiration_months: months,
  category_ids: [],
}));

const submissions: Record<string, unknown>[] = [];

const myTraining = () => ({
  visibility: VISIBILITY,
  hours_summary: {
    total_records: 41,
    total_hours: 212,
    completed_courses: 41,
    year_to_date_courses: 14,
    year_to_date_hours: 49,
    year: YEAR,
  },
  requirements_summary: { total_requirements: 3, met_requirements: 1, avg_compliance: 74 },
  requirements_detail: REQUIREMENTS,
  optional_requirements_detail: OPTIONAL,
  leaves_of_absence: [
    { id: 'loa-1', leave_type: 'medical', start_date: inDays(-200), end_date: inDays(-110), excuses_training: true },
  ],
  leave_month_rule: 'A month counts as on leave when the leave covers most of it.',
  training_records: RECORDS,
  certifications: CERTIFICATIONS,
  skill_test_expirations: [],
  enrollments: ENROLLMENTS,
  shift_stats: null,
  shift_reports: [],
  submissions,
});

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

// Registered after signIn's fixtures, so these answer first for their URLs.
async function mockTraining(page: Page) {
  await page.route('**/api/v1/training/module-config/my-training**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/my-training')) return json(route, myTraining());
    // The History tab's paged records; not opened here, but must not get the summary shape.
    return json(route, { items: [], total: 0, page: 1, page_size: 25, years: [] });
  });
  await page.route('**/api/v1/training/module-config/config', (route) =>
    json(route, { practical_skills_method: 'skills_testing' })
  );
  await page.route('**/api/v1/training/shift-evaluations/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/cohorts/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/waivers/requests/attention**', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/training/waivers/requests/mine**', (route) => json(route, []));
  await page.route('**/api/v1/training/submissions/config**', (route) =>
    json(route, {
      require_approval: true,
      allowed_training_types: null,
      max_hours_per_submission: null,
      member_instructions: null,
      field_config: {},
    })
  );
  await page.route('**/api/v1/training/categories**', (route) => json(route, []));
  await page.route('**/api/v1/training/programs/requirements**', (route) => json(route, []));
  await page.route('**/api/v1/training/submissions/crew/context**', (route) => json(route, { can_record: false }));
  await page.route('**/api/v1/training/submissions/my**', (route) => json(route, submissions));
  await page.route(
    (url) => url.pathname === '/api/v1/training/submissions',
    (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const created = {
        ...body,
        id: `sub-${submissions.length + 1}`,
        status: 'pending_review',
        submitted_at: NOW.toISOString(),
        attachments: [],
        file_removals: [],
        reviewer_notes: null,
        reviewed_at: null,
      };
      submissions.unshift(created);
      return json(route, created, 201);
    }
  );
  await page.route('**/api/v1/training/courses**', (route) => json(route, COURSES));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 6-member-04-training', async ({ page }) => {
  // A chapter runs minutes, not the config's two-minute allowance for a short.
  test.setTimeout(600_000);
  if (process.env.VIDEO_DEBUG) {
    page.on('request', (r) => {
      if (r.url().includes('/api/v1/')) console.log('REQ', r.method(), r.url().replace(/^.*\/api\/v1/, ''));
    });
    page.on('console', (m) => {
      if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 300));
    });
  }
  await page.clock.setFixedTime(NOW);
  await prepare(page);
  await signIn(page);
  await mockTraining(page);
  await page.goto('/dashboard');
  await settle(page);

  const main = page.getByRole('main');
  const nav = page.getByRole('navigation', { name: 'Side navigation' });
  const section = (title: string) => main.getByRole('button', { name: new RegExp(`^${title}`) }).first();

  await recordShots(page, '6-member-04-training', async (shot) => {
    await shot('intro', async () => {
      await page.waitForTimeout(600);
      await tap(page, menuEntry(nav, { name: 'Training', exact: true }));
      await page.waitForTimeout(400);
      await tap(page, menuEntry(nav, { name: 'My Training', exact: true }));
      await page.waitForURL('**/training/my-training');
      await settle(page);
    });
    await shot('overview', async () => {
      await page.waitForTimeout(400);
    });
    await shot('required', async () => {
      await centre(page, main.getByText('Required Training').first());
    });
    await shot('upcoming', async () => {
      await centre(page, main.getByText('Upcoming Expirations & Due Dates').first());
    });
    await shot('certs', async () => {
      const certs = main.getByRole('button', { name: 'Certifications', exact: true });
      await tap(page, certs);
      await expect(certs).toHaveAttribute('aria-expanded', 'true');
      await page.waitForTimeout(400);
      // E-204118 is only on the Certifications list, not on Upcoming.
      await centre(page, main.getByText('#E-204118').or(main.getByText('E-204118')).first());
    });
    await shot('hours', async () => {
      await centre(page, main.getByText('Annual Training Hours').first());
    });
    await shot('leave', async () => {
      await centre(page, main.getByText(/Adjusted for 3 months on leave/).first());
    });
    await shot('certreq', async () => {
      await centre(page, main.getByText('Rope Rescue Awareness').first());
    });
    await shot('open', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(700);
      await tap(
        page,
        main
          .getByRole('button', { name: 'Submit Training' })
          .or(main.getByRole('link', { name: 'Submit Training' }))
          .first()
      );
      await page.waitForURL('**/training/submit');
      await settle(page);
    });
    await shot('form', async () => {
      const course = page.locator('#course-name');
      await tap(page, course);
      await course.pressSequentially('Rope Rescue Awareness', { delay: 28 });
      await page.locator('#training-type').selectOption('certification');
      await page.locator('#completion-date').fill(inDays(-14));
      await page.locator('#start-time').fill('08:00');
      await tap(page, main.getByRole('button', { name: '8h', exact: true }));
      const instructor = page.locator('#instructor');
      await tap(page, instructor);
      await instructor.pressSequentially('Capt. R. Alvarez, State Fire Academy', { delay: 22 });
      const covered = page.locator('#description');
      await tap(page, covered);
      await covered.pressSequentially('Knots, anchors and a low-angle raise.', { delay: 22 });
      await page.waitForTimeout(300);
    });
    await shot('cert', async () => {
      const box = main.getByLabel('This training earned a certification');
      await centre(page, box);
      if (!(await box.isChecked())) await tap(page, box);
      const number = page.locator('#certification-number');
      await tap(page, number);
      await number.pressSequentially('RRA-55120', { delay: 30 });
      const agency = page.locator('#issuing-agency');
      await tap(page, agency);
      await agency.pressSequentially('State Fire Academy', { delay: 26 });
      await page.locator('#expiration-date').fill(inDays(1080));
      await page.waitForTimeout(300);
      await centre(page, main.getByText(/Attach certificate/).first());
    });
    await shot('submit', async () => {
      await tap(page, page.getByRole('button', { name: 'Submit', exact: true }).last());
      await main.getByText('Training Submitted').first().waitFor({ timeout: 15_000 });
      await settle(page);
    });
    await shot('pending', async () => {
      await tap(page, menuEntry(nav, { name: 'My Training', exact: true }));
      await page.waitForURL('**/training/my-training');
      await settle(page);
      const self = section('Self-Reported Training');
      await centre(page, self);
      await tap(page, self);
      await page.waitForTimeout(500);
      await centre(page, main.getByText(/Pending review/i).first());
    });
    await shot('pipeline', async () => {
      await centre(page, main.getByText('Firefighter I Pipeline').first());
    });
    await shot('library', async () => {
      await tap(page, menuEntry(nav, { name: 'Course Library', exact: true }));
      await page.waitForURL('**/training/courses');
      await settle(page);
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
