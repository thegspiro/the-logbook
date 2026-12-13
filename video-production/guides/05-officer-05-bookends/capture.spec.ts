import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { inDays, json } from '../10-pipelines-01-progress/pipeline';
import { LIBRARY, MODULE_CONFIG, SUMMARY as SKILLS_SUMMARY, TRAUMA_ITEM } from '../15-skills-01-sheet/skills';
import { listRow, queue } from '../15-skills-03-validate/queue';

/**
 * Training Officer Part 1, Chapters 1 and 5 — the introduction and "What
 * You've Built, and What's Next", on a landscape tablet.
 *
 * Opens on Training Administration's Overview, the same dashboard and data as
 * 05-officer-01-dashboard: 75% compliant, four certificates expiring inside
 * ninety days, and a capacity-limited Hazmat class with three seats open (all
 * asserted). The role beats are narrated from the seeded Training Officer
 * position in DEFAULT_POSITIONS (backend/app/core/permissions.py), which holds
 * events.manage as well as events.view — not the "view access to Events" the
 * script says — so the capture signs in with events.manage and the hub header
 * shows Create Session (asserted). After the Part 1 / Part 2 beat the
 * dashboard is reloaded off camera for the close: Requirements Status, Recent
 * Completions, Training Hours and Members Needing Intervention.
 *
 * Then four quick cuts of Part 2: the Compliance Matrix queue, Program
 * Management › Reports' Compliance Report (its export request asserted), the
 * cohort wizard's preview of Recruit School (driven off camera, as in
 * 14-cohorts-02-generate, from a smaller copy of its data kept here: that
 * guide's shared course.ts carries an unused parameter that fails this
 * capture's type check), and an accepted skills test scorecard (from
 * 15-skills-03-validate's data). Every name, date and number is invented;
 * the dashboard's dates are relative to the render day.
 */

const SCREEN = { width: 1180, height: 820 };
const DASHBOARD_URL = '/training/admin?page=dashboard&tab=overview';

// The training grants every screen below needs, plus events.manage, which the
// seeded Training Officer position holds and which puts Create Session in the
// hub header.
const PERMISSIONS = ['training.view', 'training.manage', 'members.view', 'events.view', 'events.manage'];

const YEAR = zoneDay(0).getUTCFullYear();
const QUARTER = Math.floor(zoneDay(0).getUTCMonth() / 3) + 1;

// ── The people, as in 05-officer-01-dashboard ───────────────────────────────

type Person = { id: string; first: string; last: string };
const person = (id: string, first: string, last: string): Person => ({
  id,
  first,
  last,
});
const KARA = person('u-kara', 'Kara', 'Smithers');
const RILEY = person('u-riley', 'Riley', 'Park');
const JOHN = person('u-john', 'John', 'Smith');
const AVERY = person('u-avery', 'Avery', 'Brooks');
const JORDAN = person('u-jordan', 'Jordan', 'Small');
const SAM = person('u-sam', 'Sam', 'Ortiz');
const DANA = person('u-dana', 'Dana', 'Smiley');
const MORGAN = person('u-morgan', 'Morgan', 'Reyes');
const QUINN = person('u-quinn', 'Quinn', 'Harper');
const full = (p: Person) => `${p.first} ${p.last}`;
// The matrix names a member "Last, First".
const filed = (p: Person) => `${p.last}, ${p.first}`;

// ── Requirements and matrix cells ───────────────────────────────────────────

const HOURS = 'Annual Training Hours';
const CPR = 'CPR / BLS Provider';
const HAZMAT = 'Hazmat Operations';

const REQUIREMENTS = [
  {
    id: 'rq-hours',
    name: HOURS,
    requirement_type: 'hours',
    frequency: 'annual',
    target: 24,
    target_unit: 'hours',
  },
  {
    id: 'rq-cpr',
    name: CPR,
    requirement_type: 'certification',
    frequency: 'biannual',
    target: null,
  },
  {
    id: 'rq-hazmat',
    name: HAZMAT,
    requirement_type: 'certification',
    frequency: 'annual',
    target: null,
  },
];

const hours = (current: number, average: number, extra: Record<string, unknown> = {}) => {
  const required = typeof extra.progress_required === 'number' ? extra.progress_required : 24;
  return {
    requirement_id: 'rq-hours',
    requirement_name: HOURS,
    status: current >= required ? 'completed' : 'in_progress',
    progress_current: current,
    progress_required: 24,
    progress_unit: 'hours',
    window_start: `${YEAR}-01-01`,
    window_end: `${YEAR}-12-31`,
    monthly_average: average,
    monthly_needed: 2,
    ...extra,
  };
};

/** A certificate expiring `days` from today; negative is already expired. */
const cert = (id: 'rq-cpr' | 'rq-hazmat', days: number) => ({
  requirement_id: id,
  requirement_name: id === 'rq-cpr' ? CPR : HAZMAT,
  status: days < 0 ? 'expired' : 'completed',
  completion_date: inDays(days - 730),
  expiry_date: inDays(days),
});

const catchUp = (id: string, name: string) => ({
  requirement_id: id,
  requirement_name: name,
  status: 'catch_up',
  catch_up_deadline: inDays(60),
});

type Standing = 'compliant' | 'at_risk' | 'non_compliant' | 'not_applicable';

const row = (p: Person, cells: Record<string, unknown>[], met: number, total: number, standing: Standing) => ({
  user_id: p.id,
  member_name: filed(p),
  requirements: cells,
  completion_pct: total === 0 ? null : Math.round((met / total) * 100),
  membership_type: p === QUINN ? 'probationary' : 'active',
  member_class: 'operational',
  requirements_met: met,
  requirements_total: total,
  standing,
});

/** Every certificate on file, in days from today, so the dashboard and matrix agree. */
const CERT_DAYS: [Person, 'rq-cpr' | 'rq-hazmat', number][] = [
  [KARA, 'rq-cpr', -41],
  [KARA, 'rq-hazmat', 212],
  [RILEY, 'rq-cpr', 26],
  [RILEY, 'rq-hazmat', 340],
  [JOHN, 'rq-cpr', 410],
  [JOHN, 'rq-hazmat', 150],
  [AVERY, 'rq-cpr', 520],
  [AVERY, 'rq-hazmat', 85],
  [JORDAN, 'rq-cpr', 300],
  [JORDAN, 'rq-hazmat', 48],
  [SAM, 'rq-cpr', 73],
  [SAM, 'rq-hazmat', 260],
  [DANA, 'rq-cpr', 600],
  [DANA, 'rq-hazmat', 190],
  [MORGAN, 'rq-cpr', 455],
  [MORGAN, 'rq-hazmat', 125],
];
const certsOf = (p: Person) => CERT_DAYS.filter(([who]) => who === p).map(([, id, days]) => cert(id, days));

const MATRIX = {
  members: [
    row(KARA, [hours(6, 0.5), ...certsOf(KARA)], 1, 3, 'non_compliant'),
    row(RILEY, [hours(20, 1.8), ...certsOf(RILEY)], 2, 3, 'at_risk'),
    row(
      JOHN,
      [
        hours(19, 2.4, {
          status: 'completed',
          progress_required: 18,
          base_required: 24,
          waived_months: 3,
          leave_months: 3,
          waiver_months: 0,
        }),
        ...certsOf(JOHN),
      ],
      3,
      3,
      'compliant'
    ),
    row(AVERY, [hours(31, 2.8), ...certsOf(AVERY)], 3, 3, 'compliant'),
    row(JORDAN, [hours(26, 2.4), ...certsOf(JORDAN)], 3, 3, 'compliant'),
    row(SAM, [hours(28, 2.5), ...certsOf(SAM)], 3, 3, 'compliant'),
    row(DANA, [hours(35, 3.2), ...certsOf(DANA)], 3, 3, 'compliant'),
    row(MORGAN, [hours(25, 2.3), ...certsOf(MORGAN)], 3, 3, 'compliant'),
    row(
      QUINN,
      [catchUp('rq-hours', HOURS), catchUp('rq-cpr', CPR), catchUp('rq-hazmat', HAZMAT)],
      0,
      0,
      'not_applicable'
    ),
  ],
  requirements: REQUIREMENTS,
  as_of: inDays(0),
  threshold_type: 'percentage',
  generated_at: new Date().toISOString(),
};

// ── The dashboard summary ───────────────────────────────────────────────────

const ahead = CERT_DAYS.filter(([, , d]) => d >= 0 && d <= 90);
const SESSION = 'Hazmat Operations Refresher';

const SUMMARY = {
  widget_metadata: {},
  stats: {
    total_members: 9,
    tracked_members: 9,
    active_requirements: 3,
    active_courses: 14,
    training_sessions: 22,
    active_programs: 2,
    graded_members: 8,
    not_applicable_members: 1,
    compliant_members: 6,
    compliance_percentage: 75,
    expiring_count: ahead.length,
    completions_last_30_days: 3,
    total_hours_this_year: 218.5,
    average_hours_per_member: 24.3,
  },
  expirations: ahead.map(([p, id, d]) => ({
    id: `rec-${p.id}-${id}`,
    member_id: p.id,
    member_name: full(p),
    course_name: id === 'rq-cpr' ? CPR : HAZMAT,
    expiration_date: inDays(d),
    days_left: d,
  })),
  recent_completions: [
    { who: MORGAN, course: 'Pump Operations Refresher', day: -3, hours: 3 },
    { who: DANA, course: 'Live Fire Evolution', day: -6, hours: 4 },
    { who: AVERY, course: 'Vehicle Extrication Drill', day: -11, hours: 3 },
  ].map(({ who, course, day, hours: spent }) => ({
    id: `done-${who.id}`,
    member_id: who.id,
    member_name: full(who),
    course_name: course,
    completion_date: inDays(day),
    hours_completed: spent,
  })),
  requirements: [
    { id: 'rq-hours', name: HOURS, due_date: `${YEAR}-12-31` },
    { id: 'rq-cpr', name: CPR, due_date: null },
    { id: 'rq-hazmat', name: HAZMAT, due_date: null },
  ],
  members_needing_intervention: [
    {
      member_id: KARA.id,
      member_name: full(KARA),
      unmet_count: 2,
      requirement_id: 'rq-hours',
    },
    {
      member_id: RILEY.id,
      member_name: full(RILEY),
      unmet_count: 1,
      requirement_id: 'rq-hours',
    },
  ],
  upcoming_session_capacity: [
    {
      session_id: 'ses-hazmat',
      title: SESSION,
      start_datetime: `${inDays(9)}T23:30:00Z`,
      capacity: 12,
      registered: 9,
      remaining: 3,
    },
  ],
  pending_validation: { count: 2 },
  requirements_at_risk: [
    {
      requirement_id: 'rq-hours',
      name: HOURS,
      members_at_risk: 2,
      applicable_members: 8,
    },
    {
      requirement_id: 'rq-cpr',
      name: CPR,
      members_at_risk: 1,
      applicable_members: 8,
    },
  ],
};

/** The hub's headline row and its queue, matching the dashboard below it. */
const HUB = {
  moduleKey: 'training',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    {
      key: 'compliance_rate',
      label: 'Compliance',
      value: '75%',
      context: '6 of 8 members current',
      fixed: false,
    },
    {
      key: 'hours_this_quarter',
      label: 'Hours this quarter',
      value: '64 hrs',
      context: `Q${QUARTER} ${YEAR} to date`,
      fixed: false,
    },
    {
      key: 'active_programs',
      label: 'Active programs',
      value: '2',
      context: '5 members enrolled',
      fixed: false,
    },
    {
      key: 'needs_attention',
      label: 'Needs attention',
      value: '1',
      context: '1 critical',
      fixed: true,
    },
  ],
  attention: [
    {
      key: 'expired_certifications',
      title: '1 certification already expired',
      detail: 'oldest lapsed 41 days ago',
      actionLabel: 'Open certifications',
      href: '/training/admin?page=dashboard&tab=expiring-certs',
      severity: 'critical',
      count: 1,
      oldestAgeDays: 41,
    },
  ],
};

// ── Part 2's quick cuts ─────────────────────────────────────────────────────

const COURSE_STAMP = '2026-01-05T15:00:00Z';
const RS_ID = 'crs-rs';
const COHORT_NAME = 'Recruit School — Fall 2027';
const START = '2027-10-04';
const COHORT_ROOM = 'loc-classroom';

const RECRUIT_SCHOOL = {
  id: RS_ID,
  organization_id: 'org-1',
  name: 'Recruit School',
  code: 'RS',
  description: 'The whole academy, from orientation to state certification.',
  training_type: 'orientation',
  duration_hours: 120,
  credit_hours: 120,
  instructor: null,
  max_participants: null,
  materials_required: [],
  category_ids: [],
  active: true,
  created_at: COURSE_STAMP,
  updated_at: COURSE_STAMP,
};

const LOCATIONS = [
  { id: COHORT_ROOM, name: 'Station 1 Classroom' },
  { id: 'loc-tower', name: 'Burn Tower' },
  { id: 'loc-bay', name: 'Station 2 Apparatus Bay' },
].map((l) => ({
  ...l,
  organization_id: 'org-1',
  is_active: true,
  description: null,
  address: null,
  created_at: COURSE_STAMP,
  updated_at: COURSE_STAMP,
}));

/** The wizard only lists current members; nobody is enrolled in this cut. */
const COHORT_MEMBERS = [
  ['u-ava', 'Ava', 'Lindqvist'],
  ['u-ben', 'Ben', 'Castillo'],
  ['u-cora', 'Cora', 'Nakamura'],
  ['u-dev', 'Dev', 'Patel'],
].map(([id = '', first = '', last = '']) => ({
  id,
  first_name: first,
  last_name: last,
  preferred_name: null,
  email: `${first.toLowerCase()}.${last.toLowerCase()}@example.org`,
  status: 'active',
  username: first.toLowerCase(),
  rank: 'probationary',
  station: 'Station 1',
}));

/** [class, section] — the order the syllabus runs in. */
const SYLLABUS: [string, string][] = [
  ['Orientation', 'Orientation & Safety'],
  ['SCBA Operations', 'Orientation & Safety'],
  ['Ladders', 'Fireground Basics'],
  ['Hose Evolutions', 'Fireground Basics'],
  ['Fire Behavior', 'Fireground Basics'],
  ['Forcible Entry', 'Fireground Basics'],
  ['Ropes & Knots', 'Fireground Basics'],
  ['Company Drill Night', 'Fireground Basics'],
  ['Ventilation', 'Fire Attack'],
  ['Search & Rescue', 'Fire Attack'],
  ['Water Supply', 'Fire Attack'],
  ['Fire Control', 'Fire Attack'],
  ['Live Fire Training', 'Fire Attack'],
  ['Hazmat Awareness', 'Certification'],
  ['Skills Review', 'Certification'],
];
const LIVE_FIRE = 'Live Fire Training';

const addDays = (key: string, n: number) => {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The preview for a Monday start on Tuesdays and Thursdays, as the backend
 * builds it: the Live Fire night keeps the burn tower from the syllabus, and
 * every other class takes the cohort's room.
 */
function preview(body: { start_date: string; location_id?: string | null }) {
  const offsets: number[] = [];
  for (let offset = 0; offsets.length < SYLLABUS.length; offset += 1) {
    if (offset % 7 === 1 || offset % 7 === 3) offsets.push(offset);
  }
  const classes = SYLLABUS.map(([title, section], i) => {
    const day = addDays(body.start_date, offsets[i] ?? 0);
    const start = zoned(new Date(`${day}T00:00:00Z`), 19, 0).toISOString();
    const [locationId, source] =
      title === LIVE_FIRE ? ['loc-tower', 'syllabus'] : [body.location_id ?? null, body.location_id ? 'cohort' : null];
    return {
      course_class_id: `cls-${i + 1}`,
      sequence: i + 1,
      title,
      class_course_name: title,
      section_name: section,
      scheduled_start: start,
      scheduled_end: new Date(new Date(start).getTime() + 180 * 60_000).toISOString(),
      credit_hours: null,
      instructor: null,
      location_id: locationId,
      location_name: LOCATIONS.find((l) => l.id === locationId)?.name ?? null,
      location_source: source,
      warnings: [] as string[],
    };
  });
  return {
    course_id: RS_ID,
    course_name: RECRUIT_SCHOOL.name,
    start_date: body.start_date,
    timezone: ZONE,
    classes,
    suggested_blackout_dates: ['2027-10-11', '2027-11-11'],
    warnings: [],
  };
}

/** An earlier intake, so the cohorts list is not empty before the wizard opens. */
const PAST_COHORT = {
  id: 'coh-spring27',
  organization_id: 'org-1',
  course_id: RS_ID,
  name: 'Recruit School — Spring 2027',
  code: null,
  description: null,
  start_date: '2027-03-01',
  end_date: '2027-04-20',
  status: 'completed',
  program_id: 'prog-rs-spring27',
  meeting_days: [1, 3],
  default_start_time: null,
  default_duration_minutes: null,
  date_roll_policy: 'next_business_day',
  blackout_dates: [],
  location_id: COHORT_ROOM,
  location: 'Station 1 Classroom',
  requires_rsvp: true,
  auto_create_records: true,
  generated_at: '2027-01-11T14:00:00Z',
  generated_by: 'user-1',
  notes: null,
  created_at: '2027-01-11T14:00:00Z',
  updated_at: null,
  created_by: 'user-1',
  course_name: RECRUIT_SCHOOL.name,
  program_name: 'Recruit School',
  class_count: 15,
  member_count: 6,
  classes: [],
  members: [],
};

/** John Smith's trauma assessment, examined by Dana Smiley and already accepted. */
const [JOHN_TEST] = queue();
if (!JOHN_TEST) throw new Error('the validation queue has no first test');
const SCORECARD = {
  ...JOHN_TEST,
  id: 't-scorecard',
  pending_validation: false,
  completed_at: `${inDays(-2)}T19:40:00Z`,
  started_at: `${inDays(-2)}T19:31:00Z`,
  created_at: `${inDays(-2)}T19:31:00Z`,
  updated_at: `${inDays(-1)}T14:05:00Z`,
  validated_at: `${inDays(-1)}T14:05:00Z`,
  validated_by_name: 'Alex Tester',
};

const state = {
  exports: [] as Record<string, unknown>[],
  previews: [] as Record<string, unknown>[],
};

async function mock(page: Page) {
  // The dashboard and the Compliance Matrix.
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) => json(route, HUB));
  await page.route('**/api/v1/training/dashboard-summary**', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/training/compliance-matrix**', (route) => json(route, MATRIX));

  // Program Management › Reports.
  await page.route('**/api/v1/training/reports/export', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.exports.push(body);
    const pdf = body.format === 'pdf';
    return route.fulfill({
      status: 200,
      contentType: pdf ? 'application/pdf' : 'text/csv',
      body: pdf ? '%PDF-1.4\n%%EOF\n' : 'Member,Standing\n',
    });
  });

  // The cohort wizard: its course, roster and rooms, and the preview.
  await page.route('**/api/v1/locations**', (route) => json(route, LOCATIONS));
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [RECRUIT_SCHOOL])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/users',
    (route) => json(route, COHORT_MEMBERS)
  );
  await page.route('**/api/v1/training/cohorts/preview', (route) => {
    const body = route.request().postDataJSON() as Parameters<typeof preview>[0];
    state.previews.push(body as Record<string, unknown>);
    return json(route, preview(body));
  });
  await page.route(
    (url) => url.pathname === '/api/v1/training/cohorts',
    (route) => json(route, [PAST_COHORT])
  );

  // Skills testing: the accepted scorecard.
  const base = '/api/v1/training/skills-testing';
  await page.route(
    (url) => url.pathname.startsWith(base),
    (route) => {
      const path = new URL(route.request().url()).pathname.slice(base.length);
      if (path === '/summary') return json(route, SKILLS_SUMMARY);
      if (path === '/templates') return json(route, [TRAUMA_ITEM, ...LIBRARY]);
      if (path === '/tests') return json(route, { items: [listRow(SCORECARD)], total: 1 });
      if (path === `/tests/${SCORECARD.id}`) return json(route, SCORECARD);
      if (path === `/tests/${SCORECARD.id}/viewers`) return json(route, []);
      return json(route, []);
    }
  );
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-05-bookends', async ({ page }) => {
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
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto(DASHBOARD_URL);

  const main = page.getByRole('main');
  // Each dashboard widget is one link, titled by its heading.
  const widget = (title: string) => main.getByRole('link', { name: new RegExp(`^${title}`) });
  const compliance = widget('Department Compliance');
  const upcoming = widget('Upcoming Expirations');
  const capacity = widget('Upcoming Session Capacity');
  const requirements = widget('Requirements Status');
  const recent = widget('Recent Completions');
  const trainingHours = widget('Training Hours');
  const intervention = widget('Members Needing Intervention');
  const title = main.getByRole('heading', {
    level: 1,
    name: 'Training Administration',
  });
  const areas = main.getByRole('tablist', { name: 'Training admin areas' });
  const createSession = main.getByRole('button', { name: 'Create Session' });

  const openDashboard = async () => {
    await compliance.waitFor({ timeout: 15_000 });
    await settle(page);
  };

  await openDashboard();
  await expect(compliance).toContainText('75%');
  await expect(compliance).toContainText('6 of 8 graded members · 1 not applicable');
  await expect(upcoming).toContainText(`${full(RILEY)} · ${CPR}`);
  await expect(capacity).toContainText(SESSION);
  await expect(capacity).toContainText('3 open');
  await expect(createSession).toBeVisible();

  await recordShots(page, '05-officer-05-bookends', async (shot) => {
    // ── Chapter 1 ──
    await shot('hook', async () => {
      await centre(page, compliance);
      await page.waitForTimeout(3500);
      await centre(page, upcoming);
    });
    await shot('dashboard', async () => {
      await page.waitForTimeout(2500);
      await centre(page, capacity);
    });
    await shot('role', async () => {
      await centre(page, areas);
    });
    await shot('reach', async () => {
      await page.waitForTimeout(3000);
      await centre(page, createSession);
    });
    await shot(
      'parts',
      async () => {
        await centre(page, title);
      },
      // The close returns to the dashboard: reloaded here, under the held frame.
      async () => {
        await page.goto(DASHBOARD_URL);
        await openDashboard();
      }
    );

    // ── Chapter 5 ──
    await shot('built', async () => {
      await expect(requirements).toContainText(HOURS);
      await expect(requirements).toContainText('Ongoing');
      await page.waitForTimeout(1500);
      await centre(page, requirements);
    });
    await shot('paid', async () => {
      await expect(recent).toContainText(`${full(MORGAN)} · Pump Operations Refresher`);
      await centre(page, recent);
      await page.waitForTimeout(2200);
      await centre(page, trainingHours);
      await page.waitForTimeout(1600);
      await centre(page, intervention);
    });
    await shot('advice', async () => {
      await centre(page, compliance);
    });

    // ── Part 2, in quick cuts ──
    await shot(
      'matrix',
      async () => {
        await tap(page, main.getByRole('tab', { name: /^Compliance Matrix/ }));
        const queueNav = main.getByRole('navigation', {
          name: 'Compliance queue',
        });
        await queueNav.waitFor();
        await settle(page);
        await expect(
          main.getByText('9 tracked members · 3 requirements · 1 non-compliant, 1 at risk, 1 not applicable')
        ).toBeVisible();
        await expect(main.getByRole('heading', { level: 3, name: filed(KARA) })).toBeVisible();
        await centre(page, queueNav);
      },
      async () => {
        await page.goto('/training/admin?page=enhancements&tab=reports');
        await main.getByRole('heading', { name: 'Reports & Analytics' }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot(
      'report',
      async () => {
        const card = main.getByRole('button', { name: /^Compliance Report/ });
        await centre(page, card);
        const [download] = await Promise.all([page.waitForEvent('download'), tap(page, card)]);
        expect(download.suggestedFilename()).toMatch(/^training_report_compliance_\d{4}-\d{2}-\d{2}\.csv$/);
        expect(state.exports).toEqual([{ report_type: 'compliance', format: 'csv' }]);
      },
      // The wizard's first two steps, as 14-cohorts-02-generate takes them.
      async () => {
        await page.goto('/training/admin?page=records&tab=cohorts');
        await main.getByText(PAST_COHORT.name).waitFor({ timeout: 15_000 });
        await settle(page);
        const next = main.getByRole('button', { name: 'Next', exact: true });
        await tap(page, main.getByRole('button', { name: 'New cohort' }).first());
        await choose(page, main.locator('#cohort-course'), RS_ID);
        await main.locator('#cohort-name').fill(COHORT_NAME);
        await tap(page, next);
        const start = main.locator('#cohort-start');
        await start.waitFor();
        await start.fill(START);
        for (const day of ['Tue', 'Thu']) {
          await tap(page, main.getByRole('button', { name: day, exact: true }));
        }
        await choose(page, main.locator('#cohort-policy'), 'next_business_day');
        await choose(page, main.locator('#cohort-location'), COHORT_ROOM);
        await tap(page, next);
        await main.getByText(/15 classes from/).waitFor({ timeout: 15_000 });
        expect(state.previews.at(-1)).toMatchObject({
          course_id: RS_ID,
          start_date: START,
          meeting_days: [1, 3],
          location_id: COHORT_ROOM,
        });
        await settle(page);
        await page.evaluate(() => window.scrollTo(0, 0));
      }
    );
    await shot(
      'cohort',
      async () => {
        await centre(page, main.getByText(/15 classes from/));
      },
      async () => {
        await page.goto(`/training/skills-testing/test/${SCORECARD.id}`);
        await main.getByRole('heading', { name: `${TRAUMA_ITEM.name} result` }).waitFor({ timeout: 15_000 });
        await settle(page);
      }
    );
    await shot('scorecard', async () => {
      const verdict = main.getByText(/^Passed/).first();
      const accepted = main.getByText(/^Accepted .* by Alex Tester\./);
      await expect(verdict).toBeVisible();
      await expect(main.getByText('John Smith', { exact: true }).first()).toBeVisible();
      await expect(accepted).toBeVisible();
      await centre(page, verdict);
      await page.waitForTimeout(2500);
      await centre(page, main.getByText('Controls major bleeding within 60 seconds'));
      await page.waitForTimeout(2000);
      await centre(page, accepted);
    });
  });
});
