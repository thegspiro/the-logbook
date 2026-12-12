import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { inDays, json } from '../10-pipelines-01-progress/pipeline';
import {
  DETAILS,
  ID,
  MILESTONES,
  OTHERS,
  PHASES,
  PROGRAM_REQUIREMENTS,
  RECRUITS,
  type Person,
} from '../11-build-01-program/built';
import {
  BUILT_REQS,
  GATED,
  NAME,
  PERMISSIONS,
  PHASE_NAMES,
  fillProgramAndPhases,
  fillRequirements,
  mockLibrary,
} from '../11-build-01-program/wizard';

/**
 * Building a Training Pipeline, Chapters 5 and 8 — "Milestones, Create, and
 * Enroll Your First Class", on a landscape tablet.
 *
 * The first two guides' program, phases and requirements are entered off
 * camera. On camera: three milestones, the Review step, Create Pipeline (the
 * build POST is asserted: four phases, the gates, seven requirements, three
 * milestones), the new program's page, and four recruits enrolled from the
 * eligibility picker (the POST is asserted). Course Cohorts is shown, not
 * used; the officer's guide covers it. Every name and number is invented.
 * The browser clock is fixed at 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;

const ELIGIBILITY = [...RECRUITS, ...OTHERS].map((p) => ({
  user_id: p.id,
  first_name: p.first,
  last_name: p.last,
  preferred_name: null,
  membership_number: p.number,
  eligible: true,
  status: 'eligible',
  reason: null,
}));

const TARGET = inDays(180);

const state = {
  build: null as null | Record<string, unknown>,
  bulk: null as null | { user_ids: string[]; target_completion_date?: string },
  enrolled: [] as Person[],
};

const roster = () =>
  state.enrolled.map((p) => ({
    id: `enr-${p.id}`,
    user_id: p.id,
    program_id: ID,
    enrolled_at: stamp(0),
    target_completion_date: TARGET,
    current_phase_id: PHASES[0]?.id,
    progress_percentage: 0,
    status: 'active',
    deadline_warning_sent: false,
    created_at: stamp(0),
    updated_at: stamp(0),
    user_name: `${p.first} ${p.last}`,
  }));

const programPath = `/api/v1/training/programs/programs/${ID}`;

async function mockProgram(page: Page) {
  await page.route('**/api/v1/training/programs/programs/build', (route) => {
    state.build = route.request().postDataJSON() as Record<string, unknown>;
    return json(route, { ...DETAILS, phases: undefined, requirements: undefined, milestones: undefined }, 201);
  });
  await page.route(
    (url) => url.pathname === programPath,
    (route) => json(route, DETAILS)
  );
  await page.route(`**${programPath}/phases**`, (route) => json(route, PHASES));
  await page.route(`**${programPath}/requirements**`, (route) => json(route, PROGRAM_REQUIREMENTS));
  await page.route(`**${programPath}/enrollments**`, (route) => json(route, roster()));
  await page.route(`**${programPath}/eligibility**`, (route) => json(route, ELIGIBILITY));
  await page.route(`**${programPath}/bulk-enroll**`, (route) => {
    const body = route.request().postDataJSON() as { user_ids: string[]; target_completion_date?: string };
    state.bulk = body;
    state.enrolled = RECRUITS.filter((p) => body.user_ids.includes(p.id));
    return json(route, { success_count: state.enrolled.length, enrolled_users: body.user_ids, errors: [] });
  });
  await page.route(
    (url) => url.pathname === '/api/v1/training/cohorts',
    (route) => json(route, [])
  );
}

interface BuiltPhase {
  name: string;
  requires_manual_advancement: boolean;
  requirements: unknown[];
  milestones: { name: string; completion_percentage_threshold: number }[];
}

function checkBuild() {
  const phases = (state.build?.phases ?? []) as BuiltPhase[];
  const program = (state.build?.program ?? {}) as Record<string, unknown>;
  const problems = [
    program.name !== NAME && 'name',
    program.time_limit_days !== 180 && 'time limit',
    JSON.stringify(phases.map((p) => p.name)) !== JSON.stringify(PHASE_NAMES) && 'phase names',
    JSON.stringify(phases.map((p) => p.requires_manual_advancement)) !==
      JSON.stringify(PHASE_NAMES.map((_, i) => (GATED as readonly number[]).includes(i))) && 'gates',
    phases.reduce((n, p) => n + p.requirements.length, 0) !== BUILT_REQS.length && 'requirements',
    JSON.stringify(phases.flatMap((p) => p.milestones.map((m) => m.completion_percentage_threshold))) !==
      JSON.stringify([25, 50, 75]) && 'milestones',
  ].filter(Boolean);
  if (problems.length) throw new Error(`build payload wrong (${problems.join(', ')}): ${JSON.stringify(state.build)}`);
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 11-build-03-launch', async ({ page }) => {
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
  await mockLibrary(page);
  await mockProgram(page);
  await page.goto('/training/admin?page=curriculum&tab=pipelines&view=new');
  await settle(page);

  const main = page.getByRole('main');
  const dialog = page.getByRole('dialog');
  const card = (n: number) =>
    main.locator('div.card').filter({ has: page.getByRole('heading', { name: `Phase ${n + 1}: ${PHASE_NAMES[n]}` }) });

  await main.getByRole('heading', { name: 'Program Information' }).waitFor();
  await fillProgramAndPhases(page);
  await main.getByRole('button', { name: 'Next' }).click();
  await main.getByRole('heading', { name: 'Requirements', exact: true }).waitFor();
  await fillRequirements(page);
  await main.getByRole('button', { name: 'Next' }).click();
  await main.getByRole('heading', { name: /^Milestones/ }).waitFor();
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(800);

  await recordShots(page, '11-build-03-launch', async (shot) => {
    await shot('hook', async () => {
      await page.waitForTimeout(1200);
    });
    await shot('what', async () => {
      await centre(page, main.getByText('overall progress in this program', { exact: false }));
    });
    const milestone = (m: (typeof MILESTONES)[number]) =>
      card(m.phase).locator('div.bg-theme-surface-secondary').first();
    const first = MILESTONES[0];
    await shot('add', async () => {
      if (!first) return;
      await centre(page, card(first.phase));
      await tap(page, card(first.phase).getByRole('button', { name: 'Add Milestone' }));
      const box = milestone(first);
      await box.getByLabel('Milestone Name *').pressSequentially(first.name, { delay: 40 });
      await box.getByLabel('Trigger at (% complete)').pressSequentially(first.pct, { delay: 120 });
      await box.getByLabel('Notification Message').pressSequentially(first.message, { delay: 20 });
    });
    await shot('more', async () => {
      for (const m of MILESTONES.slice(1)) {
        await centre(page, card(m.phase));
        await tap(page, card(m.phase).getByRole('button', { name: 'Add Milestone' }));
        const box = milestone(m);
        await box.getByLabel('Milestone Name *').pressSequentially(m.name, { delay: 35 });
        await box.getByLabel('Trigger at (% complete)').fill(m.pct);
        await box.getByLabel('Notification Message').fill(m.message);
      }
    });
    await shot('additive', async () => {
      await centre(page, main.getByText("don't gate advancement", { exact: false }));
    });
    await shot('review', async () => {
      await tap(page, main.getByRole('button', { name: 'Next' }));
      await main.getByRole('heading', { name: 'Review Your Pipeline' }).waitFor();
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(800);
      await centre(page, main.getByText('Days Limit'));
    });
    await shot('readback', async () => {
      for (const n of [0, 1, 3]) {
        await centre(page, main.getByRole('heading', { name: `Phase ${n + 1}: ${PHASE_NAMES[n]}` }));
        await page.waitForTimeout(900);
      }
    });
    await shot('create', async () => {
      await centre(page, main.getByRole('button', { name: 'Create Pipeline' }));
      await tap(page, main.getByRole('button', { name: 'Create Pipeline' }));
      await page.waitForURL(`**/training/programs/${ID}`);
      checkBuild();
      await main.getByRole('heading', { name: NAME }).first().waitFor();
      await settle(page);
    });
    await shot('editable', async () => {
      await centre(page, main.getByText(PHASE_NAMES[1] ?? '').first());
      await page.waitForTimeout(800);
      await centre(page, main.getByText(PHASE_NAMES[3] ?? '').first());
    });
    await shot('enroll', async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('tab', { name: 'Enrollments' }));
      await page.waitForTimeout(600);
      await tap(page, main.getByRole('button', { name: 'Enroll', exact: true }));
      await dialog.getByText('6 of 6 eligible').waitFor();
    });
    await shot('select', async () => {
      for (const p of RECRUITS) {
        const row = dialog.getByRole('button', { name: new RegExp(`^${p.first} ${p.last}`) });
        await centre(page, row);
        await tap(page, row);
        await page.waitForTimeout(250);
      }
      await centre(page, dialog.locator('#enroll-target-date'));
      await dialog.locator('#enroll-target-date').fill(TARGET);
      await page.waitForTimeout(500);
      await tap(page, dialog.getByRole('button', { name: 'Enroll 4 Members' }));
      await page.getByText(`Enrolled 4 member(s) in ${NAME}`).first().waitFor();
      if (
        JSON.stringify(state.bulk?.user_ids ?? []) !== JSON.stringify(RECRUITS.map((p) => p.id)) ||
        state.bulk?.target_completion_date !== TARGET
      )
        throw new Error(`bulk enroll sent ${JSON.stringify(state.bulk)}`);
    });
    await shot('enrolled', async () => {
      await dialog.waitFor({ state: 'hidden' });
      await centre(page, main.getByText(`${RECRUITS[0]?.first} ${RECRUITS[0]?.last}`).first());
    });
    await shot('cohort', async () => {
      await page.goto('/training/cohorts');
      await settle(page);
      await main.getByRole('button', { name: 'New cohort' }).first().waitFor();
      await page.waitForTimeout(800);
    });
    await shot('cohortb', async () => {
      await centre(page, main.getByRole('button', { name: 'New cohort' }).first());
    });
    await shot('think', async () => {
      await page.waitForTimeout(500);
    });
    await shot('live', async () => {
      await page.goto(`/training/programs/${ID}`);
      await settle(page);
      await tap(page, main.getByRole('tab', { name: 'Enrollments' }));
      await centre(page, main.getByText(`${RECRUITS[3]?.first} ${RECRUITS[3]?.last}`).first());
    });
    await shot('outro', async () => {
      await page.waitForTimeout(500);
    });
  });
});
