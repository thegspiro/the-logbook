import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import {
  MILESTONES,
  PHASES,
  PROGRAM,
  PROGRAM_REQUIREMENTS,
  REQS,
  inDays,
  json,
} from '../10-pipelines-01-progress/pipeline';

/**
 * Training Pipelines, Officer's Guide, Chapters 1 and 2 — "What a Pipeline
 * Is, and Enrolling Members", on a landscape tablet.
 *
 * The training officer opens the recruit academy the member guides used,
 * reads its phases, and opens the Enrollments tab: five members by name,
 * status and percentage. The Enroll picker answers from the eligibility
 * endpoint — seven of twelve eligible (a graduate among them), one flagged as in another program,
 * three already enrolled, two held by a prerequisite program — in the
 * backend's own wording (TrainingProgramService). Four members are enrolled
 * with a target date (the POST is asserted) and join the roster at 0%.
 * Then Course Cohorts → New cohort walks course, schedule, preview and
 * roster to the confirm step, without generating. Every name, number and
 * address is invented; email addresses are example.org. The browser clock
 * is fixed at 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);
const iso = (d: Date) => d.toISOString();
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;

const PERMISSIONS = [
  'members.view',
  'organization.view',
  'events.view',
  'training.view',
  'training.view_all',
  'training.manage',
  'scheduling.view',
  'documents.view',
  'meetings.view',
  'elections.view',
];

const DETAILS = {
  ...PROGRAM,
  active: true,
  time_limit_days: 180,
  allows_concurrent_enrollment: false,
  prerequisite_programs: [{ id: 'prog-fitness', name: 'Pre-Academy Fitness Course', active: true }],
  phases: PHASES,
  requirements: Object.values(REQS),
  milestones: MILESTONES.map((m) => ({
    id: m.id,
    program_id: PROGRAM.id,
    name: m.name,
    description: m.description,
    completion_percentage_threshold: m.completion_percentage_threshold,
    item_match_mode: m.item_match_mode,
    items: m.items.map(({ item_type, item_id, name }) => ({ item_type, item_id, name })),
    created_at: stamp(-200),
  })),
  total_requirements: PROGRAM_REQUIREMENTS.length,
  total_required: PROGRAM_REQUIREMENTS.length,
};

interface Person {
  id: string;
  first: string;
  last: string;
  number: string;
}
const person = (id: string, first: string, last: string, number: string): Person => ({ id, first, last, number });

const AVERY = person('u-avery', 'Avery', 'Delgado', '231');
const BROOKE = person('u-brooke', 'Brooke', 'Whitfield', '232');
const CALEB = person('u-caleb', 'Caleb', 'Ortiz', '233');
const DANA = person('u-dana', 'Dana', 'Kowalski', '234');
const ELENA = person('u-elena', 'Elena', 'Marsh', '235');
const FINN = person('u-finn', 'Finn', 'Abernathy', '236');
const JORDAN = person('u-jordan', 'Jordan', 'Vega', '219');
const MORGAN = person('u-morgan', 'Morgan', 'Lee', '212');
const QUINN = person('u-quinn', 'Quinn', 'Harper', '239');
const RILEY = person('u-riley', 'Riley', 'Thompson', '214');
const SAM = person('u-sam', 'Sam', 'Okafor', '221');
const TYLER = person('u-tyler', 'Tyler', 'Nguyen', '238');
const EVERYONE = [AVERY, BROOKE, CALEB, DANA, ELENA, FINN, JORDAN, MORGAN, QUINN, RILEY, SAM, TYLER];

const PREREQUISITE = 'Must first complete: Pre-Academy Fitness Course';

const eligibility = (p: Person, status: string, eligible: boolean, reason: string | null = null) => ({
  user_id: p.id,
  first_name: p.first,
  last_name: p.last,
  preferred_name: null,
  membership_number: p.number,
  eligible,
  status,
  reason,
});

// Eligible first, then the rest, each alphabetical, as the endpoint orders it.
const ELIGIBILITY = [
  eligibility(AVERY, 'eligible', true),
  eligibility(BROOKE, 'eligible', true),
  eligibility(CALEB, 'eligible', true),
  eligibility(DANA, 'concurrent', true, 'Also enrolled in another program'),
  eligibility(ELENA, 'eligible', true),
  eligibility(FINN, 'eligible', true),
  // A graduate may enroll again: only an active enrollment in this program
  // blocks (TrainingProgramService.get_enrollment_eligibility).
  eligibility(MORGAN, 'eligible', true),
  eligibility(JORDAN, 'enrolled', false, 'Already enrolled in this program'),
  eligibility(QUINN, 'prerequisite', false, PREREQUISITE),
  eligibility(RILEY, 'enrolled', false, 'Already enrolled in this program'),
  eligibility(SAM, 'enrolled', false, 'Already enrolled in this program'),
  eligibility(TYLER, 'prerequisite', false, PREREQUISITE),
];

const TARGET = inDays(180);

const enrollment = (p: Person, status: string, percentage: number, enrolledDaysAgo: number, phase = 'ph-2') => ({
  id: `enr-${p.id}`,
  user_id: p.id,
  program_id: PROGRAM.id,
  enrolled_at: stamp(-enrolledDaysAgo),
  target_completion_date: inDays(180 - enrolledDaysAgo),
  current_phase_id: phase,
  progress_percentage: percentage,
  status,
  deadline_warning_sent: false,
  created_at: stamp(-enrolledDaysAgo),
  updated_at: stamp(-2),
  user_name: `${p.first} ${p.last}`,
});

const ROSTER = [
  enrollment(MORGAN, 'completed', 100, 170, 'ph-3'),
  enrollment(RILEY, 'active', 84, 120, 'ph-3'),
  enrollment(JORDAN, 'active', 58, 120),
  enrollment(SAM, 'active', 46, 120),
];

const state = {
  enrolled: [] as Person[],
  bulk: null as null | { user_ids: string[]; target_completion_date?: string },
  previews: 0,
};

const roster = () => [
  ...ROSTER,
  ...state.enrolled.map((p) => ({ ...enrollment(p, 'active', 0, 0, 'ph-1'), target_completion_date: TARGET })),
];

// A Tuesday about two weeks out, so the Tuesday/Thursday pattern lands cleanly.
const START_OFFSET = (() => {
  for (let n = 12; n < 19; n++) if (new Date(`${inDays(n)}T12:00:00Z`).getUTCDay() === 2) return n;
  return 14;
})();
const START = inDays(START_OFFSET);

const COURSE = {
  id: 'course-academy',
  organization_id: 'org-1',
  name: 'Recruit Academy',
  code: 'RA-101',
  training_type: 'certification',
  program_id: PROGRAM.id,
  active: true,
  created_at: stamp(-200),
  updated_at: stamp(-200),
};

const CLASS_TITLES = [
  'Orientation and Fireground Safety',
  'PPE and SCBA',
  'Hose Lines and Fire Streams',
  'Ground Ladders',
  'Search and Rescue',
  'Ventilation',
];
const CLASS_DAYS = [0, 2, 7, 9, 14, 16];

const PREVIEW = () => ({
  course_id: COURSE.id,
  course_name: COURSE.name,
  start_date: START,
  timezone: ZONE,
  classes: CLASS_TITLES.map((title, i) => {
    const day = zoneDay(START_OFFSET + (CLASS_DAYS[i] ?? 0));
    return {
      course_class_id: `cc-${i + 1}`,
      sequence: i + 1,
      title,
      scheduled_start: iso(zoned(day, 18, 30)),
      scheduled_end: iso(zoned(day, 21, 30)),
      location_name: null,
      warnings: [],
    };
  }),
  suggested_blackout_dates: [],
  warnings: [],
});

const USERS = EVERYONE.map((p) => ({
  id: p.id,
  username: `${p.first}.${p.last}`.toLowerCase(),
  email: `${p.first}.${p.last}@example.org`.toLowerCase(),
  first_name: p.first,
  last_name: p.last,
  membership_number: p.number,
  status: 'active',
  roles: [],
  created_at: stamp(-300),
})).sort((a, b) => a.last_name.localeCompare(b.last_name));

const programPath = `/api/v1/training/programs/programs/${PROGRAM.id}`;

async function mockOfficer(page: Page) {
  await page.route(
    (url) => url.pathname === programPath,
    (route) => json(route, DETAILS)
  );
  await page.route(`**${programPath}/phases**`, (route) => json(route, PHASES));
  await page.route(`**${programPath}/requirements**`, (route) => json(route, PROGRAM_REQUIREMENTS));
  await page.route(`**${programPath}/enrollments**`, (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    return json(
      route,
      roster().filter((e) => !status || e.status === status)
    );
  });
  await page.route(`**${programPath}/eligibility**`, (route) => json(route, ELIGIBILITY));
  await page.route(`**${programPath}/bulk-enroll**`, (route) => {
    const body = route.request().postDataJSON() as { user_ids: string[]; target_completion_date?: string };
    state.bulk = body;
    state.enrolled = EVERYONE.filter((p) => body.user_ids.includes(p.id));
    return json(route, {
      success_count: state.enrolled.length,
      enrolled_users: state.enrolled.map((p) => p.id),
      errors: [],
    });
  });
  await page.route(
    (url) => url.pathname === '/api/v1/training/cohorts',
    (route) => json(route, [])
  );
  await page.route('**/api/v1/training/cohorts/preview**', (route) => {
    state.previews += 1;
    return json(route, PREVIEW());
  });
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [COURSE])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, USERS)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/locations',
    (route) => json(route, [])
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 09-pipelines-officer-01-enrolling', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mockOfficer(page);
  await page.goto(`/training/programs/${PROGRAM.id}`);
  await settle(page);

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const member = (p: Person) => dialog.getByRole('button', { name: new RegExp(`^${p.first} ${p.last}`) });

  await recordShots(page, '09-pipelines-officer-01-enrolling', async (shot) => {
    await shot('hook', async () => {
      await main.getByRole('heading', { name: PROGRAM.name }).first().waitFor();
      await page.waitForTimeout(1200);
    });
    await shot('requirement', async () => {
      await centre(page, main.getByText(REQS.hours.name).first());
    });
    await shot('program', async () => {
      await centre(page, main.getByText(PHASES[1]?.name ?? '').first());
    });
    await shot('spreadsheet', async () => {
      await centre(page, main.getByText(REQS.rides.name).first());
    });
    await shot('roster', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('tab', { name: 'Enrollments' }));
      await main.getByText(`${JORDAN.first} ${JORDAN.last}`).waitFor();
      await centre(page, main.getByText('58% complete').first());
    });
    await shot('open', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Enroll', exact: true }));
      await dialog.getByText('7 of 12 eligible').waitFor();
    });
    await shot('picker', async () => {
      await centre(page, dialog.getByText('Show eligible only'));
    });
    await shot('tags', async () => {
      await tap(page, dialog.getByText('Show eligible only'));
      await member(TYLER).waitFor();
      await centre(page, dialog.getByText('Also enrolled in another program'));
    });
    await shot('hard', async () => {
      await centre(page, member(TYLER));
      await page.waitForTimeout(1500);
      await centre(page, member(JORDAN));
    });
    await shot('bulk', async () => {
      await tap(page, dialog.getByText('Show eligible only'));
      await member(AVERY).waitFor();
      for (const p of [AVERY, BROOKE, CALEB, DANA]) {
        await centre(page, member(p));
        await tap(page, member(p));
        await page.waitForTimeout(250);
      }
      await centre(page, dialog.locator('#enroll-target-date'));
      await dialog.locator('#enroll-target-date').fill(TARGET);
      await page.waitForTimeout(500);
      await centre(page, dialog.getByRole('button', { name: 'Enroll 4 Members' }));
    });
    await shot('result', async () => {
      await tap(page, dialog.getByRole('button', { name: 'Enroll 4 Members' }));
      await page.getByText(`Enrolled 4 member(s) in ${PROGRAM.name}`).first().waitFor();
      const ids = JSON.stringify(state.bulk?.user_ids ?? []);
      if (
        ids !== JSON.stringify([AVERY.id, BROOKE.id, CALEB.id, DANA.id]) ||
        state.bulk?.target_completion_date !== TARGET
      )
        throw new Error(`bulk enroll sent ${JSON.stringify(state.bulk)}`);
      await dialog.waitFor({ state: 'hidden' });
      await main.getByText(`${DANA.first} ${DANA.last}`).waitFor();
      await centre(page, main.getByText(`${AVERY.first} ${AVERY.last}`).first());
    });
    await shot('cohort', async () => {
      await page.goto('/training/cohorts');
      await settle(page);
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'New cohort' }).first());
      await main.locator('#cohort-course').waitFor();
    });
    await shot('wizard', async () => {
      await main.locator('#cohort-course').selectOption(COURSE.id);
      await page.waitForTimeout(700);
      await tap(page, main.getByRole('button', { name: 'Next' }));
      await main.locator('#cohort-start').fill(START);
      await page.waitForTimeout(400);
      for (const day of ['Tue', 'Thu']) {
        await tap(page, main.getByRole('button', { name: day, exact: true }));
        await page.waitForTimeout(250);
      }
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('button', { name: 'Next' }));
      await main.getByText(CLASS_TITLES[0] ?? '').waitFor();
      if (state.previews !== 1) throw new Error(`previewed ${state.previews} times`);
      await page.waitForTimeout(1200);
      await centre(page, main.getByText(CLASS_TITLES[3] ?? ''));
    });
    await shot('roster-step', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await tap(page, main.getByRole('button', { name: 'Next' }));
      await main.getByText('Who is taking this course?').waitFor();
      for (const p of [FINN, ELENA, JORDAN]) {
        const row = main.getByRole('checkbox', { name: new RegExp(`${p.first} ${p.last}`) });
        await centre(page, row);
        await tap(page, row);
        await page.waitForTimeout(250);
      }
      await main.getByText('3 selected').waitFor();
      await centre(page, main.getByText('Selected members are enrolled in the pipeline', { exact: false }));
    });
    await shot('confirm', async () => {
      await tap(page, main.getByRole('button', { name: 'Next' }));
      await main.getByText('Ready to generate').waitFor();
      await centre(page, main.getByText('existing pipeline', { exact: false }));
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
