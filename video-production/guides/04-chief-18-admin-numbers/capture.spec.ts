import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay } from '../../lib/recorder';
import type { TrainingDashboardSummary } from '../../../frontend/src/services/trainingServices';
import { attentionButton, openAttention } from '../../lib/adminHub';
import { json } from '../10-pipelines-01-progress/pipeline';

/**
 * Fire Chief guide, Chapter 6 — "The Numbers at the Top of Every Admin Page",
 * on a landscape tablet.
 *
 * Members, Training, Inventory and Events administration open the same way:
 * a line of numbers, the button that opens the Needs attention queue, then the
 * tabs. Each summary is
 * mocked in the shape and wording `AdminHubService.get_summary` produces —
 * labels from MODULE_REGISTRY, value and context from each metric's resolver,
 * queue titles from each module's attention builder — and the fourth
 * number is always the queue's own count, on the button.
 *
 * Then Members › Settings › Headline metrics: Not cleared is swapped for
 * Screenings current, and the department default is saved for everyone (the
 * PUT body is asserted). Last, the same page for an officer who holds
 * members.manage but not medical_screening.view: the screening card reads "—"
 * (UNKNOWN_VALUE) rather than vanishing, and the queue, which reads screening
 * records, is empty for them (attention_permission).
 *
 * The tab bodies are the E2E fixtures'. Every number is invented.
 */

const SCREEN = { width: 1180, height: 820 };
const CHIEF = [...TEST_USER.permissions, 'medical_screening.view'];

interface Metric {
  key: string;
  label: string;
  value: string;
  context: string;
  fixed?: boolean;
}
interface Item {
  key: string;
  title: string;
  detail: string;
  actionLabel: string;
  href: string;
  severity: 'critical' | 'warning';
  count: number;
  oldestAgeDays: number | null;
}

const MEMBER_METRICS: Record<string, Metric> = {
  active_members: { key: 'active_members', label: 'Active', value: '48', context: 'across 3 membership types' },
  probationary_members: {
    key: 'probationary_members',
    label: 'Probationary',
    value: '6',
    context: 'still on probation',
  },
  not_cleared_members: {
    key: 'not_cleared_members',
    label: 'Not cleared',
    value: '9',
    context: 'not cleared to staff',
  },
  members_on_leave: { key: 'members_on_leave', label: 'On leave', value: '2', context: 'leave of absence' },
  screening_current: {
    key: 'screening_current',
    label: 'Screenings current',
    value: '92%',
    context: '44 of 48 members current',
  },
  prospective_members: {
    key: 'prospective_members',
    label: 'Prospects',
    value: '11',
    context: 'in the pipeline',
  },
};
const MEMBER_DESCRIPTIONS: Record<string, string> = {
  active_members: 'Members on the roster with an active status',
  probationary_members: 'Members still serving their probationary period',
  not_cleared_members:
    "Members who may not staff today: still in training, on leave, out of compliance, or by an officer's decision",
  members_on_leave: 'Members on a recorded leave of absence',
  screening_current:
    'Share of members meeting every screening requirement that applies to them, as the Compliance tab grades it',
  prospective_members: 'Applicants moving through the membership pipeline',
};

const MEMBER_QUEUE: Item[] = [
  {
    key: 'screenings_not_compliant',
    title: '4 members not compliant with medical screening',
    detail: 'a screening expired, failed or not yet recorded',
    actionLabel: 'Open compliance',
    href: '/medical-screening?tab=compliance',
    severity: 'critical',
    count: 4,
    oldestAgeDays: null,
  },
  {
    key: 'stalled_applications',
    title: '2 applications waiting over 14 days',
    detail: 'oldest waiting 23 days',
    actionLabel: 'Open pipeline',
    href: '/prospective-members',
    severity: 'warning',
    count: 2,
    oldestAgeDays: 23,
  },
];

const OTHER: Record<string, { metrics: Metric[]; attention: Item[] }> = {
  training: {
    metrics: [
      { key: 'compliance_rate', label: 'Compliance', value: '87.5%', context: '42 of 48 members current' },
      { key: 'hours_this_quarter', label: 'Hours this quarter', value: '1,840', context: 'Q4 2026 to date' },
      { key: 'active_programs', label: 'Active programs', value: '6', context: 'open for enrollment' },
    ],
    attention: [
      {
        key: 'pending_submissions',
        title: '5 training submissions awaiting approval',
        detail: 'oldest waiting 4 days · 31.5 hours total',
        actionLabel: 'Review queue',
        href: '/training/admin?page=records&tab=submissions',
        severity: 'critical',
        count: 5,
        oldestAgeDays: 4,
      },
      {
        key: 'expiring_certifications',
        title: '3 certifications expire within 60 days',
        detail: 'soonest in 12 days',
        actionLabel: 'Notify members',
        href: '/training/admin?page=dashboard&tab=expiring-certs',
        severity: 'warning',
        count: 3,
        oldestAgeDays: null,
      },
    ],
  },
  inventory: {
    metrics: [
      { key: 'items_tracked', label: 'Items tracked', value: '1,262', context: 'in service' },
      { key: 'issued_to_members', label: 'Issued to members', value: '214', context: 'held by 46 members' },
      { key: 'out_for_repair', label: 'Out for repair', value: '7', context: 'in maintenance' },
    ],
    attention: [
      {
        key: 'below_par',
        title: '4 items below par level',
        detail: '1 out of stock entirely',
        actionLabel: 'Review items',
        href: '/inventory/admin/items?low_stock=true',
        severity: 'critical',
        count: 4,
        oldestAgeDays: null,
      },
    ],
  },
  events: {
    metrics: [
      { key: 'upcoming_events', label: 'Upcoming', value: '9', context: 'in the next 30 days' },
      { key: 'rsvps_this_week', label: 'RSVPs this week', value: '63', context: '51 going' },
      { key: 'check_ins_logged', label: 'Check-ins logged', value: '388', context: 'logged in the last 30 days' },
    ],
    attention: [
      {
        key: 'public_requests',
        title: '2 public event requests awaiting a reply',
        detail: 'oldest waiting 3 days',
        actionLabel: 'Open requests',
        href: '/events/admin?tab=requests',
        severity: 'critical',
        count: 2,
        oldestAgeDays: 3,
      },
    ],
  },
};

const sim = {
  selected: ['active_members', 'probationary_members', 'not_cleared_members'],
  appliesToEveryone: true,
  medical: true,
  puts: [] as Record<string, unknown>[],
};

/** `_attention_context`: the oldest age if any item has one, else a count. */
const attentionContext = (items: Item[]) => {
  if (items.length === 0) return 'nothing waiting';
  const ages = items.map((i) => i.oldestAgeDays).filter((a): a is number => !!a);
  if (ages.length) {
    const oldest = Math.max(...ages);
    return `oldest waiting ${oldest} ${oldest === 1 ? 'day' : 'days'}`;
  }
  return `${items.length} ${items.length === 1 ? 'exception' : 'exceptions'}`;
};

function summary(moduleKey: string) {
  const members = moduleKey === 'members';
  const metrics = members
    ? sim.selected.map((key) => {
        const metric = MEMBER_METRICS[key] ?? { key, label: key, value: '—', context: '' };
        // _render_metric: a metric the viewer may not read keeps its card.
        return key === 'screening_current' && !sim.medical ? { ...metric, value: '—', context: '' } : metric;
      })
    : (OTHER[moduleKey]?.metrics ?? []);
  const attention = members ? (sim.medical ? MEMBER_QUEUE : []) : (OTHER[moduleKey]?.attention ?? []);
  return {
    moduleKey,
    generatedAt: new Date().toISOString(),
    timezone: ZONE,
    metrics: [
      ...metrics.map((m) => ({ ...m, fixed: false })),
      {
        key: 'needs_attention',
        label: 'Needs attention',
        value: String(attention.length),
        context: attentionContext(attention),
        fixed: true,
      },
    ],
    attention,
  };
}

function memberSettings() {
  return {
    moduleKey: 'members',
    options: [
      ...Object.values(MEMBER_METRICS).map((m) => ({
        key: m.key,
        label: m.label,
        description: MEMBER_DESCRIPTIONS[m.key] ?? '',
        value: m.value,
        unavailableReason: null,
        fixed: false,
      })),
      {
        key: 'needs_attention',
        label: 'Needs attention',
        description: 'Items waiting on you',
        value: String(MEMBER_QUEUE.length),
        unavailableReason: null,
        fixed: true,
      },
    ],
    selected: sim.selected,
    appliesToEveryone: sim.appliesToEveryone,
    isPersonal: false,
    departmentDefault: sim.selected,
    builtInDefault: ['active_members', 'probationary_members', 'not_cleared_members'],
  };
}

/**
 * GET /training/dashboard-summary, the page under Training Administration's
 * header: the same compliance, certifications and submissions its header counts.
 */
const ymd = (offset: number) => zoneDay(offset).toISOString().slice(0, 10);
const TRAINING_DASHBOARD: TrainingDashboardSummary = {
  widget_metadata: {},
  stats: {
    total_members: 48,
    tracked_members: 48,
    active_requirements: 9,
    active_courses: 14,
    training_sessions: 31,
    active_programs: 6,
    graded_members: 48,
    not_applicable_members: 0,
    compliant_members: 42,
    compliance_percentage: 87.5,
    expiring_count: 3,
    completions_last_30_days: 57,
    total_hours_this_year: 6912,
    average_hours_per_member: 144,
  },
  expirations: [
    {
      id: 'x-1',
      member_id: 'm-1',
      member_name: 'Sam Okafor',
      course_name: 'CPR / BLS Provider',
      expiration_date: ymd(12),
      days_left: 12,
    },
    {
      id: 'x-2',
      member_id: 'm-2',
      member_name: 'Dana Whitfield',
      course_name: 'EMT-Basic',
      expiration_date: ymd(27),
      days_left: 27,
    },
    {
      id: 'x-3',
      member_id: 'm-3',
      member_name: 'Jordan Reyes',
      course_name: 'Hazmat Operations',
      expiration_date: ymd(44),
      days_left: 44,
    },
  ],
  recent_completions: [
    {
      id: 'c-1',
      member_id: 'm-4',
      member_name: 'Casey Morgan',
      course_name: 'Hose Line Advancement',
      completion_date: ymd(-3),
      hours_completed: 2,
    },
    {
      id: 'c-2',
      member_id: 'm-5',
      member_name: 'Riley Park',
      course_name: 'Hose Line Advancement',
      completion_date: ymd(-3),
      hours_completed: 2,
    },
  ],
  requirements: [],
  members_needing_intervention: [],
  upcoming_session_capacity: [],
  pending_validation: { count: 5 },
  requirements_at_risk: [],
};

/** The first of the members the numbers count, as GET /users/with-roles lists them. */
const ROSTER = (
  [
    ['Avery', 'Brooks', 'fire_chief', 'life'],
    ['Dana', 'Whitfield', 'captain', 'regular'],
    ['Jordan', 'Reyes', 'lieutenant', 'regular'],
    ['Sam', 'Okafor', 'firefighter', 'regular'],
    ['Casey', 'Morgan', 'firefighter', 'regular'],
    ['Riley', 'Park', 'firefighter', 'probationary'],
  ] as const
).map(([first, last, rank, standing], i) => ({
  id: `m-${String(i + 1)}`,
  organization_id: 'org-1',
  username: `${first}_${last}`.toLowerCase(),
  email: `${first}.${last}@example.com`.toLowerCase(),
  first_name: first,
  middle_name: null,
  last_name: last,
  preferred_name: null,
  full_name: `${first} ${last}`,
  display_name: `${first} ${last}`,
  membership_number: `OFD-0${String(141 + i)}`,
  phone: null,
  mobile: null,
  photo_url: null,
  status: standing === 'probationary' ? 'probationary' : 'active',
  membership_type: standing === 'regular' ? 'active' : standing,
  member_class: 'operational',
  member_status: standing,
  compliance_exempt: false,
  hire_date: ymd(-400 * (7 - i)),
  rank,
  station: i % 2 ? 'Station 2' : 'Station 1',
  platoon: null,
  roles: [],
}));

async function mockHubs(page: Page) {
  await page.route(
    (url) => ['/api/v1/users', '/api/v1/users/with-roles'].includes(url.pathname),
    (route) => json(route, ROSTER)
  );
  await page.route('**/api/v1/training/dashboard-summary**', (route) => json(route, TRAINING_DASHBOARD));
  await page.route('**/api/v1/admin-hub/*/summary**', (route: Route) => {
    const moduleKey = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    return json(route, summary(moduleKey));
  });
  await page.route('**/api/v1/admin-hub/members/metrics', (route: Route) => {
    const request = route.request();
    if (request.method() === 'PUT') {
      const body = request.postDataJSON() as { metricKeys: string[]; appliesToEveryone: boolean };
      sim.puts.push(body);
      sim.selected = body.metricKeys;
      sim.appliesToEveryone = body.appliesToEveryone;
    }
    return json(route, memberSettings());
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 04-chief-18-admin-numbers', async ({ page }) => {
  test.setTimeout(600_000);
  await prepare(page);
  await signIn(page, { permissions: CHIEF });
  await mockHubs(page);

  const main = page.getByRole('main');
  const metricsRow = main.getByRole('list', {
    name: 'Headline metrics',
    exact: true,
  });
  const figure = (label: string) => metricsRow.getByRole('listitem').filter({ hasText: label });

  const openHub = async (path: string, title: string) => {
    // The member profile's event attendance requirements. None are set up in
    // this department, so the section stays empty rather than showing a failed read.
    await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
    await page.goto(path);
    await expect(main.getByRole('heading', { name: title, level: 1 })).toBeVisible({ timeout: 15_000 });
    await settle(page);
  };

  // Each hub is a lazily loaded chunk: visit them once off camera so a
  // navigation on camera does not stop on the Loading screen.
  await openHub('/training/admin', 'Training Administration');
  await openHub('/inventory/admin', 'Inventory Administration');
  await openHub('/events/admin', 'Events Administration');
  await openHub('/members/admin', 'Members Administration');

  await recordShots(page, '04-chief-18-admin-numbers', async (shot) => {
    // ── Four pages, one frame ──

    await shot(
      'members',
      async () => {
        await expect(figure('Probationary')).toBeVisible();
        await expect(main.getByText('No current members.')).toHaveCount(0);
        await page.waitForTimeout(2500);
        await openAttention(page);
        await expect(main.getByText('4 members not compliant with medical screening')).toBeVisible();
        await centre(page, main.getByText('2 applications waiting over 14 days'));
        await page.waitForTimeout(1500);
      },
      async () => {
        await openHub('/training/admin', 'Training Administration');
      }
    );

    await shot(
      'training',
      async () => {
        await expect(figure('Hours this quarter')).toBeVisible();
        await openAttention(page);
        await expect(main.getByText('5 training submissions awaiting approval')).toBeVisible();
        await page.waitForTimeout(2000);
      },
      async () => {
        await openHub('/inventory/admin', 'Inventory Administration');
      }
    );

    await shot('inventory', async () => {
      await expect(figure('Issued to members')).toBeVisible();
      await page.waitForTimeout(1500);
      await openHub('/events/admin', 'Events Administration');
      await expect(figure('Check-ins logged')).toBeVisible();
      await page.waitForTimeout(1500);
    });

    // ── Choosing the numbers ──

    await shot('settings', async () => {
      await openHub('/members/admin?tab=settings', 'Members Administration');
      const heading = main.getByRole('heading', { name: 'Headline metrics', level: 2 });
      await centre(page, heading);
      await expect(main.getByText('Slot 4 · fixed')).toBeVisible();
      await page.waitForTimeout(2500);
    });

    await shot('swap', async () => {
      const remove = main.getByRole('button', { name: 'Remove Not cleared from slot 3' });
      await centre(page, remove);
      await tap(page, remove);
      const available = main.getByRole('heading', { name: 'Available in Members', level: 2 });
      await centre(page, available);
      const screening = main
        .locator('section')
        .filter({ has: page.getByRole('heading', { name: 'Available in Members', level: 2 }) })
        .getByRole('listitem')
        .filter({ has: page.getByText('Screenings current', { exact: true }) });
      await tap(page, screening.getByRole('button', { name: 'Add', exact: true }));
      await expect(screening).toContainText('In slot 3');
      await page.waitForTimeout(1500);
    });

    await shot(
      'scope',
      async () => {
        const everyone = main.getByRole('switch', {
          name: 'Apply these four metrics to everyone who can see this page',
        });
        await centre(page, everyone);
        await expect(everyone).toHaveAttribute('aria-checked', 'true');
        await page.waitForTimeout(2500);
        const save = main.getByRole('button', { name: 'Save metrics' });
        await tap(page, save);
        await expect
          .poll(() => sim.puts)
          .toEqual([
            { metricKeys: ['active_members', 'probationary_members', 'screening_current'], appliesToEveryone: true },
          ]);
        await expect(page.getByText('Headline metrics saved')).toBeVisible();
        await centre(page, metricsRow);
        await expect(figure('Screenings current')).toContainText('92%');
        await page.waitForTimeout(1500);
      },
      async () => {
        // Signed in again, off camera, as someone without medical_screening.view.
        sim.medical = false;
        await signIn(page, { permissions: TEST_USER.permissions });
        await mockHubs(page);
        await openHub('/members/admin', 'Members Administration');
      }
    );

    // ── Without medical_screening.view ──

    await shot('unknown', async () => {
      await expect(figure('Screenings current')).toContainText('—');
      await expect(attentionButton(page)).toHaveCount(0);
      await centre(page, figure('Screenings current'));
      await page.waitForTimeout(3000);
    });

    await shot('outro', async () => {
      await settle(page);
    });
  });
});
