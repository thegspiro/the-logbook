import { test, type Page } from '@playwright/test';

import { signIn } from '../../../frontend/src/e2e/helpers';
import { SCALE, ZONE, centre, prepare, recordShots, settle, tap, zoneDay, zoned } from '../../lib/recorder';
import { inDays, json, req } from '../10-pipelines-01-progress/pipeline';
import { DETAILS, ID, PHASES, PROGRAM_REQUIREMENTS, RECRUITS } from '../11-build-01-program/built';
import { LIBRARY, PERMISSIONS, PHASE_NAMES, PROGRAMS } from '../11-build-01-program/wizard';

/**
 * Building a Training Pipeline, Chapters 6 and 7 — "Recertification,
 * Prerequisites, and Reminders", on a landscape tablet.
 *
 * On an EMT recertification pipeline the officer switches on a 24-month
 * cycle pinned to March 30 (the PATCH is asserted). On the recruit school the
 * third guide built: a prerequisite program, concurrent enrollment switched
 * off and a reminder schedule, in one save (asserted); Phase 3 gated behind
 * Phases 1 and 2 (asserted); a requirement made "Do this first" (asserted);
 * and a library requirement linked for new enrollees only, so the four
 * recruits already in have it waived (asserted). Every name and number is
 * invented. The browser clock is fixed at 9 AM.
 */

const SCREEN = { width: 1180, height: 820 };
const NOW = zoned(zoneDay(0), 9, 0);
const stamp = (n: number) => `${inDays(n)}T15:00:00Z`;

const FITNESS = {
  id: 'prog-fitness',
  organization_id: 'org-1',
  name: 'Pre-Academy Fitness Course',
  description: 'Eight weeks of conditioning before the academy starts.',
  structure_type: 'flexible',
  active: true,
  created_at: stamp(-500),
  updated_at: stamp(-500),
};

const EMT_ID = 'prog-emt';
const EMT_REQS = [
  req('rq-national', 'National Component Hours', 'hours', { required_hours: 20 }),
  req('rq-local', 'Local Component Hours', 'hours', { required_hours: 10 }),
  req('rq-cpr', 'CPR Card', 'certification'),
];
const EMT_LINKS = EMT_REQS.map((r, i) => ({
  id: `pr-emt-${i + 1}`,
  program_id: EMT_ID,
  phase_id: null,
  requirement_id: r.id,
  is_required: true,
  is_prerequisite: false,
  sort_order: i,
  created_at: stamp(-400),
  requirement: r,
}));

const state = {
  emt: {} as Record<string, unknown>,
  ffrs: {} as Record<string, unknown>,
  phase: null as null | { id: string; body: Record<string, unknown> },
  prerequisite: null as null | { id: string; body: Record<string, unknown> },
  added: null as null | Record<string, unknown>,
};

const emt = () => ({
  id: EMT_ID,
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
  recert_enabled: false,
  created_at: stamp(-400),
  updated_at: stamp(-30),
  phases: [],
  requirements: EMT_REQS,
  milestones: [],
  ...state.emt,
});

const ffrs = () => {
  const ids = (state.ffrs.prerequisite_program_ids as string[] | undefined) ?? [];
  return {
    ...DETAILS,
    reminder_conditions: { days_before_deadline: [30, 14, 7] },
    ...state.ffrs,
    prerequisite_programs: [FITNESS]
      .filter((p) => ids.includes(p.id))
      .map(({ id, name }) => ({ id, name, active: true })),
    phases: phases(),
  };
};

const phases = () =>
  PHASES.map((p) => (state.phase?.id === p.id ? { ...p, ...state.phase.body } : { ...p, prerequisite_phase_ids: [] }));

const links = () => [
  ...PROGRAM_REQUIREMENTS.map((pr) => (state.prerequisite?.id === pr.id ? { ...pr, ...state.prerequisite.body } : pr)),
  ...(state.added
    ? [
        {
          id: 'ffrs-pr-added',
          program_id: ID,
          phase_id: state.added.phase_id,
          requirement_id: state.added.requirement_id,
          is_required: true,
          is_prerequisite: false,
          sort_order: PROGRAM_REQUIREMENTS.length,
          created_at: stamp(0),
          requirement: LIBRARY.find((l) => l.id === state.added?.requirement_id),
        },
      ]
    : []),
];

const ROSTER = RECRUITS.map((p) => ({
  id: `enr-${p.id}`,
  user_id: p.id,
  program_id: ID,
  enrolled_at: stamp(-1),
  target_completion_date: inDays(179),
  current_phase_id: PHASES[0]?.id,
  progress_percentage: 0,
  status: 'active',
  deadline_warning_sent: false,
  created_at: stamp(-1),
  updated_at: stamp(-1),
  user_name: `${p.first} ${p.last}`,
}));

async function mockPrograms(page: Page) {
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/programs',
    (route) => json(route, [...PROGRAMS, FITNESS, { ...DETAILS, phases: undefined, requirements: undefined }])
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/programs/requirements',
    (route) => json(route, LIBRARY)
  );
  await page.route(
    (url) => url.pathname === '/api/v1/training/courses',
    (route) => json(route, [])
  );
  for (const [id, details, programLinks, roster, patch] of [
    [EMT_ID, emt, () => EMT_LINKS, [], state.emt],
    [ID, ffrs, links, ROSTER, state.ffrs],
  ] as const) {
    const path = `/api/v1/training/programs/programs/${id}`;
    await page.route(
      (url) => url.pathname === path,
      (route) => {
        if (route.request().method() === 'PATCH') {
          Object.assign(patch, route.request().postDataJSON() as Record<string, unknown>);
          return json(route, details());
        }
        return json(route, details());
      }
    );
    await page.route(`**${path}/phases**`, (route) => {
      const m = new URL(route.request().url()).pathname.match(/\/phases\/([^/]+)$/);
      if (route.request().method() === 'PATCH' && m?.[1]) {
        state.phase = { id: m[1], body: route.request().postDataJSON() as Record<string, unknown> };
        return json(
          route,
          phases().find((p) => p.id === m[1])
        );
      }
      return json(route, id === ID ? phases() : []);
    });
    await page.route(`**${path}/requirements**`, (route) => {
      const request = route.request();
      const m = new URL(request.url()).pathname.match(/\/requirements\/([^/]+)$/);
      if (request.method() === 'PATCH' && m?.[1]) {
        state.prerequisite = { id: m[1], body: request.postDataJSON() as Record<string, unknown> };
        return json(
          route,
          links().find((l) => l.id === m[1])
        );
      }
      if (request.method() === 'POST') {
        state.added = request.postDataJSON() as Record<string, unknown>;
        return json(route, links().at(-1), 201);
      }
      return json(route, programLinks());
    });
    await page.route(`**${path}/enrollments**`, (route) => json(route, roster));
  }
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 11-build-04-rules', async ({ page }) => {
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
  await mockPrograms(page);
  await page.goto(`/training/programs/${EMT_ID}`);
  await settle(page);

  const main = page.getByRole('main');
  const editor = page.getByRole('dialog', { name: 'Edit pipeline details' });

  await recordShots(page, '11-build-04-rules', async (shot) => {
    await shot('hook', async () => {
      await main.getByRole('heading', { name: 'EMT Recertification' }).first().waitFor();
      await page.waitForTimeout(1200);
    });
    await shot('recert', async () => {
      await tap(page, main.getByRole('button', { name: 'Edit', exact: true }));
      const box = editor.getByRole('checkbox', { name: 'Recertification cycle (auto-reset)' });
      await centre(page, box);
      await tap(page, box);
      await editor.locator('#ep-recert-interval').waitFor();
    });
    await shot('months', async () => {
      const months = editor.locator('#ep-recert-interval');
      await centre(page, months);
      await months.fill('');
      await months.pressSequentially('24', { delay: 150 });
    });
    await shot('anchor', async () => {
      await centre(page, editor.locator('#ep-recert-month'));
      await page.waitForTimeout(800);
      await editor.locator('#ep-recert-month').selectOption('3');
      await page.waitForTimeout(400);
      await editor.locator('#ep-recert-day').pressSequentially('30', { delay: 150 });
    });
    await shot('auto', async () => {
      await tap(page, editor.getByRole('button', { name: 'Save' }));
      await page.getByText('Pipeline updated').first().waitFor();
      if (
        state.emt.recert_enabled !== true ||
        state.emt.recert_interval_months !== 24 ||
        state.emt.recert_anchor_month !== 3 ||
        state.emt.recert_anchor_day !== 30
      )
        throw new Error(`recert PATCH sent ${JSON.stringify(state.emt)}`);
      await editor.waitFor({ state: 'hidden' });
    });
    await shot('prereq', async () => {
      await page.goto(`/training/programs/${ID}`);
      await settle(page);
      await tap(page, main.getByRole('button', { name: 'Edit', exact: true }));
      const fitness = editor.getByRole('checkbox', { name: FITNESS.name });
      await centre(page, fitness);
      await tap(page, fitness);
    });
    await shot('concurrent', async () => {
      const concurrent = editor.getByRole('checkbox', {
        name: 'Allow members to be enrolled in other programs at the same time',
      });
      await centre(page, concurrent);
      await tap(page, concurrent);
      await page.waitForTimeout(400);
      await centre(page, editor.getByText('flags members who are already in another program', { exact: false }));
    });
    await shot('reminders', async () => {
      const days = editor.locator('#ep-warn-extra');
      await centre(page, days);
      await days.fill('');
      await days.pressSequentially('90, 30, 7', { delay: 90 });
      await page.waitForTimeout(400);
      await editor.locator('#ep-warn-below').pressSequentially('80', { delay: 150 });
    });
    await shot('saved', async () => {
      await tap(page, editor.getByRole('button', { name: 'Save' }));
      await page.getByText('Pipeline updated').first().waitFor();
      const reminders = state.ffrs.reminder_conditions as Record<string, unknown> | undefined;
      if (
        JSON.stringify(state.ffrs.prerequisite_program_ids) !== JSON.stringify([FITNESS.id]) ||
        state.ffrs.allows_concurrent_enrollment !== false ||
        JSON.stringify(reminders?.days_before_deadline) !== '[90,30,7]' ||
        reminders?.send_if_below_percentage !== 80
      )
        throw new Error(`program PATCH sent ${JSON.stringify(state.ffrs)}`);
      await editor.waitFor({ state: 'hidden' });
      await centre(page, main.getByText(FITNESS.name).first());
    });
    const phaseEditor = page.getByRole('dialog', { name: 'Edit phase' });
    await shot('phase', async () => {
      const edit = main.getByRole('button', { name: 'Edit phase' }).nth(2);
      await centre(page, edit);
      await tap(page, edit);
      for (const n of [0, 1]) {
        const box = phaseEditor.getByRole('checkbox', { name: `Phase ${n + 1}: ${PHASE_NAMES[n]}` });
        await centre(page, box);
        await tap(page, box);
        await page.waitForTimeout(400);
      }
    });
    await shot('why', async () => {
      await tap(page, phaseEditor.getByRole('button', { name: 'Save' }));
      await phaseEditor.waitFor({ state: 'hidden' });
      if (
        state.phase?.id !== PHASES[2]?.id ||
        JSON.stringify(state.phase?.body.prerequisite_phase_ids) !== JSON.stringify([PHASES[0]?.id, PHASES[1]?.id])
      )
        throw new Error(`phase PATCH sent ${JSON.stringify(state.phase)}`);
      await centre(page, main.getByText("Members can't start this phase until they finish", { exact: false }));
    });
    await shot('first', async () => {
      const lab = PROGRAM_REQUIREMENTS[2];
      const chip = main
        .locator('div.bg-theme-surface-secondary')
        .filter({ hasText: lab?.requirement?.name ?? '' })
        .getByRole('button', { name: 'Any order' });
      await centre(page, chip);
      await tap(page, chip);
      await page.getByText('Members must finish this before the rest of this stage').first().waitFor();
      if (state.prerequisite?.id !== lab?.id || state.prerequisite?.body.is_prerequisite !== true)
        throw new Error(`prerequisite PATCH sent ${JSON.stringify(state.prerequisite)}`);
    });
    await shot('visible', async () => {
      await page.waitForTimeout(500);
    });
    const adder = page.getByRole('dialog');
    await shot('add', async () => {
      const add = main.getByRole('button', { name: 'Add requirement' }).first();
      await centre(page, add);
      await tap(page, add);
      await adder.getByPlaceholder('Search requirements…').pressSequentially('SCBA', { delay: 90 });
      await tap(page, adder.getByRole('radio', { name: /SCBA Fit Test/ }));
      await centre(page, adder.getByText('Members already enrolled'));
    });
    await shot('choice', async () => {
      const later = adder.getByRole('radio', { name: /Only members who enroll from now on/ });
      await tap(page, later);
      await page.waitForTimeout(600);
      await tap(page, adder.getByRole('button', { name: 'Link requirement' }));
      await adder.waitFor({ state: 'hidden' });
      if (state.added?.requirement_id !== 'lib-scba' || state.added?.apply_to_current_enrollments !== false)
        throw new Error(`requirement POST sent ${JSON.stringify(state.added)}`);
      await centre(page, main.getByText('SCBA Fit Test').first());
    });
    await shot('outro', async () => {
      await page.waitForTimeout(500);
    });
  });
});
