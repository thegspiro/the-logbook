import { expect, test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, choose, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import { inDays, json } from '../10-pipelines-01-progress/pipeline';
import { MODULE_CONFIG } from '../15-skills-01-sheet/skills';

/**
 * Training Officer Part 1, Chapter 2 — "The Training Officer Dashboard", on a
 * landscape tablet.
 *
 * A training officer opens Training Administration's Overview. The dashboard
 * reads 75% compliant (six of eight graded members, one not applicable), and
 * Upcoming Expirations lists four certificates in the next ninety days but not
 * the CPR card Kara Smithers let lapse 41 days ago (both asserted). Expiring
 * Certs does list that lapsed card; narrowing the window to thirty days asks
 * the server for thirty days and leaves Kara's and Riley Park's (asserted).
 * The Compliance Matrix queue opens on Kara (six of twenty-four hours, CPR
 * expired), steps to Riley (CPR due soon), shows John Smith's target reduced
 * for leave, then — reloaded off camera from the dashboard's intervention
 * link — lands filtered on the two members with open items (asserted). Every
 * name, date and number is invented; dates are relative to the render day.
 */

const SCREEN = { width: 1180, height: 820 };

const YEAR = zoneDay(0).getUTCFullYear();
const QUARTER = Math.floor(zoneDay(0).getUTCMonth() / 3) + 1;

// ── The people, in the dashboard's "First Last" ─────────────────────────────

type Person = { id: string; first: string; last: string };
const person = (id: string, first: string, last: string): Person => ({ id, first, last });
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
// The matrix and the Expiring Certs list both name a member "Last, First".
const filed = (p: Person) => `${p.last}, ${p.first}`;

// ── Requirements and matrix cells ───────────────────────────────────────────

const HOURS = 'Annual Training Hours';
const CPR = 'CPR / BLS Provider';
const HAZMAT = 'Hazmat Operations';

const REQUIREMENTS = [
  { id: 'rq-hours', name: HOURS, requirement_type: 'hours', frequency: 'annual', target: 24, target_unit: 'hours' },
  { id: 'rq-cpr', name: CPR, requirement_type: 'certification', frequency: 'biannual', target: null },
  { id: 'rq-hazmat', name: HAZMAT, requirement_type: 'certification', frequency: 'annual', target: null },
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

/** Every certificate on file, in days from today, so all three screens agree. */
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

// ── Expiring Certs: lapsed ones too, soonest first, as the endpoint sends ───

const expiring = (days: number) =>
  CERT_DAYS.filter(([, , d]) => d <= days)
    .sort((a, b) => a[2] - b[2])
    .map(([p, id, d]) => ({
      user_id: p.id,
      member_name: filed(p),
      requirement_id: id,
      requirement_name: id === 'rq-cpr' ? CPR : HAZMAT,
      expiry_date: inDays(d),
      days_until_expiry: d,
      status: d < 0 ? 'expired' : 'expiring_soon',
    }));

// ── The dashboard summary ───────────────────────────────────────────────────

const ahead = CERT_DAYS.filter(([, , d]) => d >= 0 && d <= 90);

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
    { member_id: KARA.id, member_name: full(KARA), unmet_count: 2, requirement_id: 'rq-hours' },
    { member_id: RILEY.id, member_name: full(RILEY), unmet_count: 1, requirement_id: 'rq-hours' },
  ],
  upcoming_session_capacity: [
    {
      session_id: 'ses-hazmat',
      title: 'Hazmat Operations Refresher',
      start_datetime: `${inDays(9)}T23:30:00Z`,
      capacity: 12,
      registered: 9,
      remaining: 3,
    },
  ],
  pending_validation: { count: 2 },
  requirements_at_risk: [
    { requirement_id: 'rq-hours', name: HOURS, members_at_risk: 2, applicable_members: 8 },
    { requirement_id: 'rq-cpr', name: CPR, members_at_risk: 1, applicable_members: 8 },
  ],
};

/** The hub's headline row and its queue, matching the dashboard below it. */
const HUB = {
  moduleKey: 'training',
  generatedAt: new Date().toISOString(),
  timezone: ZONE,
  metrics: [
    { key: 'compliance_rate', label: 'Compliance', value: '75%', context: '6 of 8 members current', fixed: false },
    {
      key: 'hours_this_quarter',
      label: 'Hours this quarter',
      value: '64 hrs',
      context: `Q${QUARTER} ${YEAR} to date`,
      fixed: false,
    },
    { key: 'active_programs', label: 'Active programs', value: '2', context: '5 members enrolled', fixed: false },
    { key: 'needs_attention', label: 'Needs attention', value: '1', context: '1 critical', fixed: true },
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

const asked: number[] = [];

async function mock(page: Page) {
  await page.route('**/api/v1/training/module-config/config', (route) => json(route, MODULE_CONFIG));
  await page.route('**/api/v1/admin-hub/training/summary**', (route) => json(route, HUB));
  await page.route('**/api/v1/training/dashboard-summary**', (route) => json(route, SUMMARY));
  await page.route('**/api/v1/training/certifications/alert-settings', (route) =>
    json(route, { enabled: true, cc_chief_on_escalation: true, include_personal_email_on_final: false })
  );
  await page.route('**/api/v1/training/expiring-certifications**', (route) => {
    const days = Number(new URL(route.request().url()).searchParams.get('days') ?? '90');
    asked.push(days);
    return json(route, expiring(days));
  });
  await page.route('**/api/v1/training/compliance-matrix**', (route) => json(route, MATRIX));
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 05-officer-01-dashboard', async ({ page }) => {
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
  await signIn(page, { permissions: ['training.view', 'training.manage'] });
  await mock(page);
  await page.goto('/training/admin?page=dashboard&tab=overview');

  const main = page.getByRole('main');
  // Each dashboard widget is one link, titled by its heading.
  const compliance = main.getByRole('link', { name: /^Department Compliance/ });
  const upcoming = main.getByRole('link', { name: /^Upcoming Expirations/ });
  const intervention = main.getByRole('link', { name: /^Members Needing Intervention/ });
  const recent = main.getByRole('link', { name: /^Recent Completions/ });
  await compliance.waitFor({ timeout: 15_000 });
  await settle(page);
  await expect(compliance).toContainText('75%');
  await expect(compliance).toContainText('6 of 8 graded members · 1 not applicable');
  await expect(upcoming).toContainText(`${full(RILEY)} · ${CPR}`);
  await expect(upcoming).toContainText('26d');
  await expect(upcoming).not.toContainText(full(KARA));
  await expect(intervention).toContainText('2 unmet');

  const queue = main.getByRole('navigation', { name: 'Compliance queue' });
  const detailName = (p: Person) => main.getByRole('heading', { level: 3, name: filed(p) });
  const filterChip = main.getByText('Only members with something open');

  await recordShots(page, '05-officer-01-dashboard', async (shot) => {
    await shot('compliance', async () => {
      await centre(page, compliance);
    });
    await shot('expirations', async () => {
      await centre(page, upcoming);
    });
    await shot('forward', async () => {
      await page.waitForTimeout(600);
    });
    await shot('intervention', async () => {
      await centre(page, intervention);
      await page.waitForTimeout(2600);
      await centre(page, recent);
    });

    await shot('expiring', async () => {
      await tap(page, main.getByRole('tab', { name: /^Expiring Certs/ }));
      const heading = main.getByRole('heading', { name: 'Expiring Certifications' });
      await heading.waitFor();
      await settle(page);
      const kara = main.getByRole('row', { name: new RegExp(filed(KARA)) });
      await expect(kara).toContainText('Expired 41d ago');
      await expect(main.getByRole('row', { name: new RegExp(filed(JORDAN)) })).toContainText('48d remaining');
      await centre(page, main.getByText('Critical (≤30d)'));
      await page.waitForTimeout(1500);
      await centre(page, kara);
    });
    await shot('window', async () => {
      const select = main.getByRole('combobox', { name: 'Expiring within' });
      await centre(page, select);
      await choose(page, select, '30');
      await expect.poll(() => asked.at(-1)).toBe(30);
      await expect(main.getByRole('row', { name: new RegExp(filed(JORDAN)) })).toHaveCount(0);
      await expect(main.getByRole('row', { name: new RegExp(filed(RILEY)) })).toContainText('26d remaining');
      await settle(page);
      await centre(page, main.getByRole('row', { name: new RegExp(filed(RILEY)) }));
    });

    await shot('matrix', async () => {
      await tap(page, main.getByRole('tab', { name: /^Compliance Matrix/ }));
      await queue.waitFor();
      await settle(page);
      await expect(
        main.getByText('9 tracked members · 3 requirements · 1 non-compliant, 1 at risk, 1 not applicable')
      ).toBeVisible();
      await centre(page, queue);
    });
    await shot('numbers', async () => {
      await expect(detailName(KARA)).toBeVisible();
      const total = main.getByText('6 of 24 hours total');
      await expect(main.getByText('0.5/2 hrs/mo avg')).toBeVisible();
      await expect(total).toBeVisible();
      await expect(main.getByText('Expired', { exact: true })).toBeVisible();
      await centre(page, total);
    });
    await shot('next', async () => {
      await tap(page, main.getByRole('button', { name: 'Next', exact: true }));
      await detailName(RILEY).waitFor();
      // The legend at the foot also reads "Due soon"; the detail row comes first.
      const soon = main.getByText('Due soon', { exact: true }).first();
      await expect(soon).toBeVisible();
      await expect(main.getByText(/^\(Expires /).first()).toBeVisible();
      await centre(page, soon);
    });
    await shot(
      'leave',
      async () => {
        await tap(page, queue.getByRole('button', { name: new RegExp(filed(JOHN)) }));
        await detailName(JOHN).waitFor();
        const note = main.getByText('Target reduced 24 → 18 hours for 3 months on leave');
        await expect(note).toBeVisible();
        await centre(page, note);
      },
      // The dashboard's cards are plain links, so following one reloads the
      // page; it happens here, under the held frame.
      async () => {
        await page.goto('/training/admin?page=dashboard&tab=compliance&status=noncompliant');
        await filterChip.waitFor({ timeout: 15_000 });
        await settle(page);
        await centre(page, filterChip);
      }
    );
    await shot('filtered', async () => {
      await expect(queue.getByRole('button')).toHaveCount(2);
      await expect(queue.getByRole('button', { name: new RegExp(filed(KARA)) })).toBeVisible();
      await expect(queue.getByRole('button', { name: new RegExp(filed(RILEY)) })).toBeVisible();
      await page.waitForTimeout(2500);
      await centre(page, main.getByRole('button', { name: 'Export CSV' }));
    });
  });
});
