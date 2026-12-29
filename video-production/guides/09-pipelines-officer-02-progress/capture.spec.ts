import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import {
  ENROLLMENT,
  MILESTONES,
  PHASES,
  PROGRAM,
  PROGRAM_REQUIREMENTS,
  RECORDS,
  REQS,
  inDays,
  json,
  record,
  type ReqKey,
} from '../10-pipelines-01-progress/pipeline';

/**
 * Training Pipelines, Officer's Guide, Chapters 3 and 4 — "How Progress
 * Updates, and Moving Members Through Phases", on a landscape tablet.
 *
 * The officer opens Jordan Vega's progress from the Enrollments tab and
 * walks the requirement rows while the six feeds are named, then logs hours
 * by hand (the PATCH is asserted). On the Phases tab Phase 2 is given the
 * officer-approval gate (the phase PATCH is asserted). Riley Thompson's last
 * Phase 2 item, the written exam, is then scored: the phase completes but
 * Riley stays in it, and Advance to next phase moves them on. Advancing
 * Jordan, whose phase is unfinished, is refused with the backend's own
 * message (TrainingProgramService.advance_phase). Every name is invented.
 * The browser clock is fixed at 9 AM.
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

const REFUSAL = "The current phase's requirements are not yet complete";

type Row = ReturnType<typeof record>;

interface Member {
  id: string;
  name: string;
  status: string;
  phase: string;
  enrolledDaysAgo: number;
  rows: Row[];
}

const done = (key: ReqKey, value: number, daysAgo: number) =>
  record(key, 'completed', 100, value, {
    completed_at: stamp(-daysAgo),
    verified_by: 'officer-1',
    progress_notes: key === 'orientation' ? { checklist_done: ['ck-1', 'ck-2', 'ck-3', 'ck-4'] } : null,
  });

const member = (id: string, name: string, status: string, phase: string, enrolledDaysAgo: number, rows: Row[]) => ({
  id: `enr-${id}`,
  name,
  status,
  phase,
  enrolledDaysAgo,
  rows: rows.map((r) => ({ ...r, id: `${r.id}-${id}`, enrollment_id: `enr-${id}` })),
});

const JORDAN = member('jordan', 'Jordan Vega', 'active', 'ph-2', 120, RECORDS);
const RILEY = member('riley', 'Riley Thompson', 'active', 'ph-2', 120, [
  done('orientation', 4, 110),
  done('sog', 2, 104),
  done('hours', 40, 9),
  done('ladders', 1, 30),
  done('hose', 1, 24),
  done('rides', 6, 5),
  record('exam', 'not_started', 0, 0, { due_date: inDays(12) }),
  record('livefire', 'not_started', 0, 0),
  record('cert', 'not_started', 0, 0),
]);
const MORGAN = member('morgan', 'Morgan Lee', 'completed', 'ph-3', 170, [
  done('orientation', 4, 160),
  done('sog', 2, 150),
  done('hours', 40, 90),
  done('ladders', 1, 80),
  done('hose', 1, 75),
  done('rides', 6, 60),
  done('exam', 1, 50),
  done('livefire', 1, 20),
  done('cert', 1, 4),
]);
const SAM = member('sam', 'Sam Okafor', 'active', 'ph-2', 120, [
  done('orientation', 4, 108),
  done('sog', 2, 100),
  record('hours', 'in_progress', 45, 18),
  done('ladders', 1, 14),
  record('hose', 'not_started', 0, 0),
  record('rides', 'in_progress', 33, 2),
  record('exam', 'not_started', 0, 0),
  record('livefire', 'not_started', 0, 0),
  record('cert', 'not_started', 0, 0),
]);
const MEMBERS: Member[] = [MORGAN, RILEY, JORDAN, SAM];

const state = {
  phases: PHASES.map((p) => ({ ...p })),
  patches: [] as { id: string; body: Record<string, unknown> }[],
  phasePatch: null as null | Record<string, unknown>,
  advances: [] as string[],
};

const overall = (m: Member) =>
  m.status === 'completed' ? 100 : Math.round(m.rows.reduce((t, r) => t + r.progress_percentage, 0) / m.rows.length);

const enrollmentOf = (m: Member) => ({
  ...ENROLLMENT,
  id: m.id,
  user_id: `u-${m.id}`,
  enrolled_at: stamp(-m.enrolledDaysAgo),
  target_completion_date: inDays(180 - m.enrolledDaysAgo),
  current_phase_id: m.phase,
  current_phase: state.phases.find((p) => p.id === m.phase),
  progress_percentage: overall(m),
  status: m.status,
  user_name: m.name,
});

const progressOf = (m: Member) => ({
  enrollment: enrollmentOf(m),
  program: PROGRAM,
  current_phase: state.phases.find((p) => p.id === m.phase),
  requirement_progress: m.rows,
  completed_requirements: m.rows.filter((r) => r.status === 'completed').length,
  total_requirements: m.rows.length,
  next_milestones: [],
  milestones: MILESTONES,
  time_remaining_days: 180 - m.enrolledDaysAgo,
  is_behind_schedule: false,
  locked_requirements: {},
});

const DETAILS = () => ({
  ...PROGRAM,
  active: true,
  time_limit_days: 180,
  allows_concurrent_enrollment: false,
  prerequisite_programs: [{ id: 'prog-fitness', name: 'Pre-Academy Fitness Course', active: true }],
  phases: state.phases,
  requirements: Object.values(REQS),
  milestones: [],
  total_requirements: PROGRAM_REQUIREMENTS.length,
  total_required: PROGRAM_REQUIREMENTS.length,
});

const programPath = `/api/v1/training/programs/programs/${PROGRAM.id}`;

function applyPatch(row: Row, body: Record<string, unknown>): Row {
  const req = row.requirement as { required_hours?: number; passing_score?: number };
  const target = req.required_hours ?? 1;
  if (typeof body.progress_value === 'number') {
    const pct = Math.min(100, Math.round((body.progress_value / Number(target)) * 100));
    return {
      ...row,
      progress_value: body.progress_value,
      progress_percentage: pct,
      status: pct >= 100 ? 'completed' : 'in_progress',
      verified_by: 'officer-1',
    } as Row;
  }
  if (typeof body.test_score === 'number') {
    const passed = body.test_score >= (req.passing_score ?? 70);
    return {
      ...row,
      progress_value: passed ? 1 : 0,
      progress_percentage: passed ? 100 : 0,
      status: passed ? 'completed' : 'in_progress',
      progress_notes: { latest_score: body.test_score, passed, test_attempts: [{ score: body.test_score, passed }] },
      completed_at: passed ? NOW.toISOString() : undefined,
      verified_by: 'officer-1',
    } as unknown as Row;
  }
  return row;
}

async function mockOfficer(page: Page) {
  await page.route(
    (url) => url.pathname === programPath,
    (route) => json(route, DETAILS())
  );
  await page.route(`**${programPath}/phases**`, (route) => {
    if (route.request().method() === 'PATCH') {
      const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
      const body = route.request().postDataJSON() as Record<string, unknown>;
      state.phasePatch = { id, ...body };
      state.phases = state.phases.map((p) =>
        p.id === id ? { ...p, requires_manual_advancement: body.requires_manual_advancement === true } : p
      );
      return json(
        route,
        state.phases.find((p) => p.id === id)
      );
    }
    return json(route, state.phases);
  });
  await page.route(`**${programPath}/requirements**`, (route) => json(route, PROGRAM_REQUIREMENTS));
  await page.route(`**${programPath}/enrollments**`, (route) => {
    const status = new URL(route.request().url()).searchParams.get('status');
    return json(route, MEMBERS.filter((m) => !status || m.status === status).map(enrollmentOf));
  });
  await page.route('**/api/v1/training/programs/enrollments/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const m = MEMBERS.find((x) => path.includes(`/enrollments/${x.id}`));
    if (!m) return route.fallback();
    if (path.endsWith('/advance-phase')) {
      state.advances.push(m.id);
      const current = state.phases.findIndex((p) => p.id === m.phase);
      const phaseRows = PROGRAM_REQUIREMENTS.filter((pr) => pr.phase_id === m.phase).map((pr) => pr.requirement_id);
      const finished = m.rows
        .filter((r) => phaseRows.includes(r.requirement_id))
        .every((r) => r.status === 'completed');
      if (!finished) return json(route, { detail: REFUSAL }, 400);
      m.phase = state.phases[current + 1]?.id ?? m.phase;
      return json(route, enrollmentOf(m));
    }
    return json(route, progressOf(m));
  });
  await page.route('**/api/v1/training/programs/progress/**', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.patches.push({ id, body });
    for (const m of MEMBERS) {
      const at = m.rows.findIndex((r) => r.id === id);
      if (at >= 0) {
        const next = applyPatch(m.rows[at] as Row, body);
        m.rows[at] = next;
        return json(route, next);
      }
    }
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 09-pipelines-officer-02-progress', async ({ page }) => {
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
  await page.goto(`/training/programs/${PROGRAM.id}?tab=enrollments`);
  await settle(page);

  const main = page.getByRole('main');
  const modal = page.getByRole('dialog', { name: /^Progress —/ });
  const row = (name: string) => modal.locator('div.bg-theme-surface-secondary', { hasText: name }).first();
  const openMember = async (m: Member) => {
    await tap(page, main.getByRole('button', { name: `Manage progress for ${m.name}` }));
    await modal.getByText(`Progress — ${m.name}`).waitFor();
    await modal.getByText(REQS.cert.name).waitFor();
  };
  const closeModal = async () => {
    await tap(page, modal.getByRole('button', { name: 'Done' }));
    await modal.waitFor({ state: 'hidden' });
  };

  await recordShots(page, '09-pipelines-officer-02-progress', async (shot) => {
    await shot('open', async () => {
      await main.getByText(JORDAN.name).waitFor();
      await page.waitForTimeout(1500);
      await openMember(JORDAN);
    });
    await shot('events', async () => {
      await centre(page, row(REQS.hours.name));
    });
    await shot('shifts', async () => {
      await centre(page, row(REQS.rides.name));
    });
    await shot('skills', async () => {
      await centre(page, row(REQS.ladders.name));
    });
    await shot('imports', async () => {
      await centre(page, row(REQS.sog.name));
    });
    await shot('selfreport', async () => {
      await centre(page, row(REQS.hours.name));
    });
    await shot('manual', async () => {
      const hours = row(REQS.hours.name);
      const input = hours.locator('input[type="number"]');
      await tap(page, input);
      await input.fill('32');
      await page.waitForTimeout(500);
      await tap(page, hours.getByRole('button', { name: 'Save' }));
      await hours.getByText('· 80%').waitFor();
      const sent = state.patches.at(-1);
      if (sent?.id !== 'rp-hours-jordan' || sent.body.progress_value !== 32)
        throw new Error(`hours patch ${JSON.stringify(sent)}`);
    });
    await shot('officer', async () => {
      await centre(page, row(REQS.ladders.name).getByText('Verified'));
    });
    await shot('twice', async () => {
      await page.waitForTimeout(600);
      await centre(page, row(REQS.hours.name));
    });
    await shot('phases', async () => {
      await closeModal();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('tab', { name: 'Phases & Requirements' }));
      await centre(page, main.getByText(PHASES[1]?.name ?? '').first());
    });
    await shot('gate', async () => {
      await tap(page, main.getByRole('button', { name: 'Edit phase' }).nth(1));
      const editor = page.getByRole('dialog', { name: 'Edit phase' });
      await editor.waitFor();
      const gate = editor.getByText('Require officer approval to advance out of this phase');
      await centre(page, gate);
      await page.waitForTimeout(500);
      await tap(page, gate);
    });
    await shot('gated', async () => {
      const editor = page.getByRole('dialog', { name: 'Edit phase' });
      await tap(page, editor.getByRole('button', { name: 'Save' }));
      await editor.waitFor({ state: 'hidden' });
      if (state.phasePatch?.id !== 'ph-2' || state.phasePatch.requires_manual_advancement !== true)
        throw new Error(`phase patch ${JSON.stringify(state.phasePatch)}`);
      await centre(page, main.getByText('Manual advancement').first());
    });
    await shot('riley', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(500);
      await tap(page, main.getByRole('tab', { name: 'Enrollments' }));
      await openMember(RILEY);
      await centre(page, row(REQS.exam.name));
    });
    await shot('score', async () => {
      const exam = row(REQS.exam.name);
      const input = exam.locator('input[type="number"]');
      await tap(page, input);
      await input.fill('88');
      await page.waitForTimeout(500);
      await tap(page, exam.getByRole('button', { name: 'Record' }));
      await exam.getByText('88% (pass)').waitFor();
      await modal.getByText('Current phase: Firefighter Fundamentals').waitFor();
      await centre(page, row(REQS.exam.name));
      await page.waitForTimeout(1800);
      await centre(page, modal.getByText('Phase 2: Firefighter Fundamentals'));
    });
    await shot('advance', async () => {
      await centre(page, modal.getByRole('button', { name: 'Advance to next phase' }));
      await tap(page, modal.getByRole('button', { name: 'Advance to next phase' }));
      await page.getByText('Advanced to the next phase').first().waitFor();
      await modal.getByText('Current phase: Live Fire & Certification').waitFor();
    });
    await shot('refused', async () => {
      await closeModal();
      await openMember(JORDAN);
      await tap(page, modal.getByRole('button', { name: 'Advance to next phase' }));
      await page.getByText(REFUSAL).first().waitFor();
      if (JSON.stringify(state.advances) !== JSON.stringify([RILEY.id, JORDAN.id]))
        throw new Error(`advances ${JSON.stringify(state.advances)}`);
      await page.waitForTimeout(1500);
    });
    await shot('outro', async () => {
      await closeModal();
      // An error message stays until it is closed, and would sit over the end.
      await tap(page, page.getByRole('button', { name: 'Close this notice' }));
      await page.waitForTimeout(400);
    });
  });
});
