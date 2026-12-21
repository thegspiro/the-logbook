import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { inDays, json, req } from '../10-pipelines-01-progress/pipeline';

/**
 * Training Pipelines, Officer's Guide, Chapters 5 and 6 — "Recertification
 * Cycles, and Fixing Mistakes", on a landscape tablet.
 *
 * An EMT recertification pipeline with no phases. The officer turns on the
 * recertification cycle in Edit pipeline details (24 months, pinned to
 * March 30; the PATCH is asserted), and a member's progress then shows the
 * next automatic reset. One requirement is reset and then a whole new cycle
 * started, each through its confirmation (both POSTs asserted). On the
 * member's training history a duplicate record is voided with a reason (the
 * DELETE and its reason are asserted). Back on the pipeline, a member who
 * recertified elsewhere is marked complete with a reason (asserted) and
 * reads Completed by hand. Every name and number is invented. The browser
 * clock is fixed at 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);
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

const PROGRAM_ID = 'prog-emt';
const NEXT_RESET = `${Number(inDays(0).slice(0, 4)) + 2}-03-30`;

const state = {
  recert: false,
  programPatch: null as null | Record<string, unknown>,
  resets: [] as string[],
  cycles: [] as string[],
  voided: null as null | { id: string; reason: string | null },
  completed: null as null | { id: string; reason: string },
};

const program = () => ({
  id: PROGRAM_ID,
  organization_id: 'org-1',
  name: 'EMT Recertification',
  description: 'Continuing education for your next two-year EMT cycle.',
  structure_type: 'flexible',
  active: true,
  is_template: false,
  time_limit_days: null,
  warning_days_before: 30,
  reminder_conditions: { days_before_deadline: [30, 14] },
  allows_concurrent_enrollment: true,
  prerequisite_programs: [],
  prerequisite_program_ids: [],
  recert_enabled: state.recert,
  recert_interval_months: state.recert ? 24 : null,
  recert_anchor_month: state.recert ? 3 : null,
  recert_anchor_day: state.recert ? 30 : null,
  created_at: stamp(-400),
  updated_at: stamp(-30),
});

const REQS = {
  national: req('rq-national', 'National Component Hours', 'hours', { required_hours: 20 }),
  local: req('rq-local', 'Local Component Hours', 'hours', { required_hours: 10 }),
  individual: req('rq-individual', 'Individual Component Hours', 'hours', { required_hours: 10 }),
  cpr: req('rq-cpr', 'CPR Card', 'certification'),
  skills: req('rq-skills', 'Skills Verification', 'skills_evaluation'),
};
type Key = keyof typeof REQS;

const LINKS = (Object.keys(REQS) as Key[]).map((key, i) => ({
  id: `pr-${key}`,
  program_id: PROGRAM_ID,
  phase_id: null,
  requirement_id: REQS[key].id,
  is_required: true,
  is_prerequisite: false,
  sort_order: i,
  created_at: stamp(-400),
  requirement: REQS[key],
}));

interface Row {
  id: string;
  enrollment_id: string;
  requirement_id: string;
  status: string;
  progress_value: number;
  progress_percentage: number;
  progress_notes: null;
  verified_by: string | null;
  created_at: string;
  updated_at: string;
  requirement: (typeof REQS)[Key];
}

const row = (enrollment: string, key: Key, value: number, pct: number): Row => ({
  id: `rp-${key}-${enrollment}`,
  enrollment_id: enrollment,
  requirement_id: REQS[key].id,
  status: pct >= 100 ? 'completed' : pct > 0 ? 'in_progress' : 'not_started',
  progress_value: value,
  progress_percentage: pct,
  progress_notes: null,
  verified_by: pct >= 100 ? 'officer-1' : null,
  created_at: stamp(-300),
  updated_at: stamp(-6),
  requirement: REQS[key],
});

interface Member {
  id: string;
  userId: string;
  name: string;
  status: string;
  reason: string | null;
  rows: Row[];
}

const member = (slug: string, name: string, status: string, values: Record<Key, [number, number]>): Member => ({
  id: `enr-${slug}`,
  userId: `u-${slug}`,
  name,
  status,
  reason: null,
  rows: (Object.keys(REQS) as Key[]).map((k) => row(`enr-${slug}`, k, values[k][0], values[k][1])),
});

const NADIA = member('nadia', 'Nadia Brooks', 'active', {
  national: [14, 70],
  local: [10, 100],
  individual: [4, 40],
  cpr: [1, 100],
  skills: [0, 0],
});
const OWEN = member('owen', 'Owen Pierce', 'active', {
  national: [6, 30],
  local: [3, 30],
  individual: [2, 20],
  cpr: [1, 100],
  skills: [0, 0],
});
const LENA = member('lena', 'Lena Fischer', 'completed', {
  national: [20, 100],
  local: [10, 100],
  individual: [10, 100],
  cpr: [1, 100],
  skills: [1, 100],
});
const MEMBERS = [LENA, NADIA, OWEN];

const overall = (m: Member) =>
  m.status === 'completed' ? 100 : Math.round(m.rows.reduce((t, r) => t + r.progress_percentage, 0) / m.rows.length);

const enrollmentOf = (m: Member) => ({
  id: m.id,
  user_id: m.userId,
  program_id: PROGRAM_ID,
  enrolled_at: stamp(-260),
  target_completion_date: NEXT_RESET,
  current_phase_id: null,
  progress_percentage: overall(m),
  status: m.status,
  completion_reason: m.reason,
  next_recert_reset_at: state.recert && m.status === 'active' ? NEXT_RESET : null,
  deadline_warning_sent: false,
  created_at: stamp(-260),
  updated_at: stamp(-6),
  user_name: m.name,
});

const progressOf = (m: Member) => ({
  enrollment: enrollmentOf(m),
  program: program(),
  requirement_progress: m.rows,
  completed_requirements: m.rows.filter((r) => r.status === 'completed').length,
  total_requirements: m.rows.length,
  next_milestones: [],
  milestones: [],
  is_behind_schedule: false,
  locked_requirements: {},
});

const clear = (r: Row): Row => ({
  ...r,
  status: 'not_started',
  progress_value: 0,
  progress_percentage: 0,
  verified_by: null,
});

const record = (id: string, course: string, daysAgo: number, hours: number, extra: Record<string, unknown> = {}) => ({
  id,
  user_id: NADIA.userId,
  course_name: course,
  training_type: 'continuing_education',
  status: 'completed',
  completion_date: inDays(-daysAgo),
  hours_completed: hours,
  voided_at: null as string | null,
  void_reason: null as string | null,
  // An approved self-report becomes an ordinary record, so it reads as entered
  // in The Logbook like everything else; the backend has no "self-reported" label.
  source: 'logbook',
  source_label: 'The Logbook',
  created_at: stamp(-daysAgo),
  updated_at: stamp(-daysAgo),
  ...extra,
});

const RECORDS = [
  record('tr-peds-2', 'Pediatric Assessment Refresher', 9, 2),
  record('tr-peds-1', 'Pediatric Assessment Refresher', 9, 2),
  record('tr-airway', 'Airway Management Lab', 23, 3),
  record('tr-trauma', 'Trauma Patient Assessment', 41, 4),
  record('tr-cpr', 'CPR for Healthcare Providers', 64, 4, { expiration_date: inDays(666) }),
];

const NADIA_USER = {
  id: NADIA.userId,
  username: 'nadia.brooks',
  email: 'nadia.brooks@example.org',
  first_name: 'Nadia',
  last_name: 'Brooks',
  membership_number: '246',
  rank: 'firefighter',
  status: 'active',
  roles: [],
  positions: [],
  created_at: stamp(-900),
};

const programPath = `/api/v1/training/programs/programs/${PROGRAM_ID}`;
const byId = (path: string) => MEMBERS.find((m) => path.includes(`/enrollments/${m.id}`));

async function mockOfficer(page: Page) {
  await page.route(
    (url) => url.pathname === programPath,
    (route) => {
      if (route.request().method() === 'PATCH') {
        state.programPatch = route.request().postDataJSON() as Record<string, unknown>;
        state.recert = state.programPatch.recert_enabled === true;
        return json(route, program());
      }
      return json(route, {
        ...program(),
        phases: [],
        requirements: Object.values(REQS),
        milestones: [],
        total_requirements: LINKS.length,
        total_required: LINKS.length,
      });
    }
  );
  await page.route(`**${programPath}/phases**`, (route) => json(route, []));
  await page.route(`**${programPath}/requirements**`, (route) => json(route, LINKS));
  await page.route(`**${programPath}/enrollments**`, (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    return json(route, MEMBERS.filter((m) => !status || m.status === status).map(enrollmentOf));
  });
  await page.route('**/api/v1/training/programs/enrollments/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const m = byId(path);
    if (!m) return route.fallback();
    if (path.endsWith('/reset')) {
      state.cycles.push(m.id);
      m.rows = m.rows.map(clear);
      return json(route, enrollmentOf(m));
    }
    if (path.endsWith('/complete')) {
      const { reason } = route.request().postDataJSON() as { reason: string };
      state.completed = { id: m.id, reason };
      m.status = 'completed';
      m.reason = reason;
      return json(route, enrollmentOf(m));
    }
    return json(route, progressOf(m));
  });
  await page.route('**/api/v1/training/programs/progress/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const id =
      path
        .replace(/\/reset$/, '')
        .split('/')
        .pop() ?? '';
    state.resets.push(id);
    for (const m of MEMBERS) {
      const at = m.rows.findIndex((r) => r.id === id);
      if (at >= 0) {
        m.rows[at] = clear(m.rows[at] as Row);
        return json(route, m.rows[at]);
      }
    }
    return json(route, { detail: 'Not found' }, 404);
  });
  await page.route('**/api/v1/training/programs/programs?**', (route) => json(route, [program()]));
  await page.route(`**/api/v1/training/module-config/members/${NADIA.userId}/requirements`, (route) =>
    json(route, {
      user_id: NADIA.userId,
      as_of: inDays(0),
      standing: null,
      leave_month_rule: '',
      requirements_summary: { total_requirements: 0, met_requirements: 0, avg_compliance: null },
      requirements_detail: [],
      optional_requirements_detail: [],
      leaves_of_absence: [],
    })
  );
  await page.route(`**/api/v1/users/${NADIA.userId}/with-roles`, (route) => json(route, NADIA_USER));
  await page.route(
    (url) => url.pathname === '/api/v1/training/records',
    (route) => {
      const skip = Number(new URL(route.request().url()).searchParams.get('skip') ?? '0');
      return json(route, skip > 0 ? [] : RECORDS);
    }
  );
  await page.route('**/api/v1/training/records/*', (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const url = new URL(route.request().url());
    const id = url.pathname.split('/').pop() ?? '';
    const reason = url.searchParams.get('reason');
    state.voided = { id, reason };
    const r = RECORDS.find((x) => x.id === id);
    if (r) {
      r.status = 'cancelled';
      r.voided_at = NOW.toISOString();
      r.void_reason = reason;
    }
    return route.fulfill({ status: 204 });
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 09-pipelines-officer-03-recert', async ({ page }) => {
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
  // The member profile's event attendance requirements. None are set up in
  // this department, so the section stays empty rather than showing a failed read.
  await page.route('**/api/v1/compliance/event-requirements/members/**', (route) => json(route, []));
  await page.goto(`/training/programs/${PROGRAM_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const editor = page.getByRole('dialog', { name: 'Edit pipeline details' });
  const modal = page.getByRole('dialog', { name: /^Progress —/ });
  const progressRow = (name: string) => modal.locator('div.bg-theme-surface-secondary', { hasText: name }).first();
  const scrollTop = async () => {
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
    await page.waitForTimeout(500);
  };

  await recordShots(page, '09-pipelines-officer-03-recert', async (shot) => {
    await shot('problem', async () => {
      await main.getByText(REQS.national.name).first().waitFor();
      await page.waitForTimeout(1500);
      await centre(page, main.getByText(REQS.cpr.name).first());
    });
    await shot('edit', async () => {
      await scrollTop();
      await tap(page, main.getByRole('button', { name: 'Edit', exact: true }));
      await editor.waitFor();
      const toggle = editor.getByText('Recertification cycle (auto-reset)');
      await centre(page, toggle);
      await page.waitForTimeout(400);
      await tap(page, toggle);
      await centre(page, editor.locator('#ep-recert-interval'));
    });
    await shot('anchor', async () => {
      await editor.locator('#ep-recert-month').selectOption('3');
      await page.waitForTimeout(400);
      await tap(page, editor.locator('#ep-recert-day'));
      await editor.locator('#ep-recert-day').fill('30');
      await page.waitForTimeout(600);
      await tap(page, editor.getByRole('button', { name: 'Save' }));
      await editor.waitFor({ state: 'hidden' });
      const sent = state.programPatch;
      if (
        sent?.recert_enabled !== true ||
        sent.recert_interval_months !== 24 ||
        sent.recert_anchor_month !== 3 ||
        sent.recert_anchor_day !== 30
      )
        throw new Error(`program patch ${JSON.stringify(sent)}`);
    });
    await shot('sweep', async () => {
      await scrollTop();
      await tap(page, main.getByRole('tab', { name: 'Enrollments' }));
      await tap(page, main.getByRole('button', { name: `Manage progress for ${NADIA.name}` }));
      await modal.getByText(REQS.skills.name).waitFor();
      await modal.getByText('Auto-resets').waitFor();
    });
    await shot('reset', async () => {
      const target = progressRow(REQS.individual.name);
      await centre(page, target);
      await tap(page, target.getByRole('button', { name: 'Reset' }));
      const ask = page.getByRole('dialog').filter({ hasText: 'Reset this requirement?' });
      await ask.waitFor();
      await page.waitForTimeout(1200);
      await tap(page, ask.getByRole('button', { name: 'Reset', exact: true }));
      await ask.waitFor({ state: 'hidden' });
      await target.getByText('· 0%').waitFor();
      if (JSON.stringify(state.resets) !== JSON.stringify(['rp-individual-enr-nadia']))
        throw new Error(`resets ${JSON.stringify(state.resets)}`);
    });
    await shot('cycle', async () => {
      await tap(page, modal.getByRole('button', { name: 'Start new cycle' }));
      const ask = page.getByRole('dialog').filter({ hasText: 'Start a new cycle?' });
      await ask.waitFor();
      await page.waitForTimeout(1500);
      await tap(page, ask.getByRole('button', { name: 'Start new cycle' }));
      await page.getByText('Started a new cycle').first().waitFor();
      if (JSON.stringify(state.cycles) !== JSON.stringify([NADIA.id]))
        throw new Error(`cycles ${JSON.stringify(state.cycles)}`);
      await modal.getByText('0/5 requirements').waitFor();
    });
    await shot('pace', async () => {
      await page.waitForTimeout(800);
    });
    await shot('safeguards', async () => {
      await tap(page, modal.getByRole('button', { name: 'Done' }));
      await modal.waitFor({ state: 'hidden' });
      await page.waitForTimeout(800);
    });
    await shot('void', async () => {
      await page.goto(`/members/${NADIA.userId}/training`);
      await settle(page);
      // This Year is the default period, which hides last December's records
      // in a January render.
      await main.getByRole('combobox', { name: 'Training period' }).selectOption({ label: 'Last 12 Months' });
      const voidButton = main.getByRole('button', { name: 'Void Pediatric Assessment Refresher' }).nth(1);
      await centre(page, voidButton);
      await page.waitForTimeout(500);
      await tap(page, voidButton);
      const ask = page.getByRole('dialog').filter({ hasText: 'Void training record' });
      await ask.waitFor();
      const reason = ask.getByRole('textbox');
      await tap(page, reason);
      await reason.pressSequentially('Entered twice for the same class.', { delay: 40 });
      await page.waitForTimeout(500);
    });
    await shot('voided', async () => {
      const ask = page.getByRole('dialog').filter({ hasText: 'Void training record' });
      await tap(page, ask.getByRole('button', { name: 'Void record' }));
      await page.getByText('Training record voided').first().waitFor();
      if (state.voided?.id !== 'tr-peds-1' || state.voided.reason !== 'Entered twice for the same class.')
        throw new Error(`void ${JSON.stringify(state.voided)}`);
      await centre(page, main.getByText('Reason: Entered twice for the same class.'));
    });
    await shot('reverse', async () => {
      await centre(page, main.getByText('Trauma Patient Assessment').first());
    });
    await shot('complete', async () => {
      await page.goto(`/training/programs/${PROGRAM_ID}?tab=enrollments`);
      await settle(page);
      const mark = main.getByRole('button', { name: `Mark pipeline complete for ${OWEN.name}` });
      await centre(page, mark);
      await page.waitForTimeout(600);
      await tap(page, mark);
      await page.getByRole('dialog').filter({ hasText: 'Mark pipeline complete?' }).waitFor();
    });
    await shot('reason', async () => {
      const ask = page.getByRole('dialog').filter({ hasText: 'Mark pipeline complete?' });
      const reason = ask.getByRole('textbox');
      await tap(page, reason);
      await reason.pressSequentially('Recertified through the state EMS office; card on file.', { delay: 35 });
      await page.waitForTimeout(500);
      await tap(page, ask.getByRole('button', { name: 'Mark complete' }));
      await page.getByText(`${OWEN.name} marked complete`).first().waitFor();
      if (state.completed?.id !== OWEN.id || !state.completed.reason.startsWith('Recertified through the state'))
        throw new Error(`complete ${JSON.stringify(state.completed)}`);
    });
    await shot('byhand', async () => {
      await centre(page, main.getByText(/^Completed by hand:/).first());
    });
    await shot('outro', async () => {
      await page.waitForTimeout(400);
    });
  });
});
