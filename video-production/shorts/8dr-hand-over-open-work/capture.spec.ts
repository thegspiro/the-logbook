import { expect, test, type Page } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  ZONE,
  centre,
  choose,
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8DR — "Hand Over a Departing Evaluator's Work", on a phone, as an
 * evaluations manager (evaluations.manage, so the list is All evaluations
 * and offers Hand over work).
 *
 * Dana Whitfield is leaving with open work in this year's review period: she
 * is the evaluator, not yet submitted, on Jordan Reyes's and Marcus Bell's
 * reviews, and is named on Lena Fontaine's Captain approval. Ruth Okafor
 * holds two others. In Hand over open work the period is chosen, then Dana
 * (3 evaluations) under Hand over the work of, then Marcus Bell under To.
 * Preview reads GET /reassign-preview with both ids and lists what would
 * move, worked out the way EvaluationService.reassignment_plan does: Jordan
 * Reyes moves Evaluator, Lena Fontaine moves Captain approval, and Marcus
 * Bell's own review is skipped with _reassignment_problem's reason ("They
 * are the member being evaluated."), so the button reads Hand over 2
 * evaluations.
 *
 * POST /reassign is answered the way require_stepup answers an unconfirmed
 * session (403, LB-AUTH-013). The manager has no second factor, so Confirm
 * it's you asks for the password; an invented one is typed (shown as dots),
 * POST /auth/step-up is asserted to carry it, and the repeated POST is
 * asserted to carry { from_user_id, to_user_id } and to be the only other
 * write. Done reloads the list, where Jordan Reyes's evaluator now reads
 * Marcus Bell.
 *
 * Every GET the signIn fixtures' catch-all answers with `{}` is recorded and
 * fails the capture. Every name is invented.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.manage', 'evaluations.conduct'];
const PASSWORD = 'example-only-passphrase';

const YEAR = zoneDay(0).getUTCFullYear();
const THIS = String(YEAR);
const LAST = String(YEAR - 1);
const PERIOD = {
  id: 'per-this',
  name: `${THIS} annual reviews`,
  start_date: `${THIS}-01-01`,
  end_date: `${THIS}-12-31`,
  is_closed: false,
  evaluations_count: 5,
  created_at: `${THIS}-01-02T15:00:00Z`,
  updated_at: `${THIS}-01-02T15:00:00Z`,
};
const LAST_PERIOD = {
  ...PERIOD,
  id: 'per-last',
  name: `${LAST} annual reviews`,
  start_date: `${LAST}-01-01`,
  end_date: `${LAST}-12-31`,
  is_closed: true,
  evaluations_count: 0,
  created_at: `${LAST}-01-02T15:00:00Z`,
  updated_at: `${LAST}-01-02T15:00:00Z`,
};

const person = (id: string, name: string) => ({ id, name });
const WHITFIELD = person('u-whitfield', 'Dana Whitfield');
const OKAFOR = person('u-okafor', 'Ruth Okafor');
const BELL = person('u-bell', 'Marcus Bell');
const REYES = person('u-reyes', 'Jordan Reyes');
const FONTAINE = person('u-fontaine', 'Lena Fontaine');
const NATARAJAN = person('u-natarajan', 'Priya Natarajan');
const MARSH = person('u-marsh', 'Theo Marsh');
const ME = person(TEST_USER.id, `${TEST_USER.first_name} ${TEST_USER.last_name}`);

/** The roster draft-options sends, by last name as draft_options sorts it. */
const MEMBERS = [BELL, FONTAINE, MARSH, NATARAJAN, OKAFOR, REYES, ME, WHITFIELD];

interface Open {
  member: { id: string; name: string };
  evaluator: { id: string; name: string };
  waiting: string;
  /** Who an approval step not yet done names, if anyone. */
  approver?: { id: string; name: string };
}

const OPEN: Open[] = [
  { member: REYES, evaluator: WHITFIELD, waiting: 'Evaluator' },
  { member: BELL, evaluator: WHITFIELD, waiting: 'Evaluator' },
  { member: FONTAINE, evaluator: OKAFOR, waiting: 'Captain approval', approver: WHITFIELD },
  { member: NATARAJAN, evaluator: OKAFOR, waiting: 'Evaluator' },
  { member: MARSH, evaluator: OKAFOR, waiting: 'Evaluator' },
];

const state = {
  moved: false,
  steppedUp: false,
  refused: 0,
  previews: [] as string[],
  stepUps: [] as Record<string, unknown>[],
  reassigns: [] as Record<string, unknown>[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const evaluationId = (row: Open) => `ev-${row.member.id}`;

function rows() {
  return OPEN.map((row) => {
    const moved = state.moved && row.evaluator.id === WHITFIELD.id && row.member.id !== BELL.id;
    return {
      id: evaluationId(row),
      member: row.member,
      evaluator: moved ? BELL : row.evaluator,
      period_id: PERIOD.id,
      period_name: PERIOD.name,
      period_start: PERIOD.start_date,
      period_end: PERIOD.end_date,
      template_name: 'Annual Member Evaluation',
      kind: 'annual',
      status: 'in_progress',
      current_step: row.waiting,
      current_step_due: `${THIS}-12-31`,
      created_at: `${THIS}-01-02T15:00:00Z`,
      overall_grade: null,
    };
  });
}

/** reassignment_options: open work counted per holder, sorted by name. */
function holders() {
  const counts = new Map<string, { user_id: string; name: string; evaluations: number }>();
  for (const row of OPEN) {
    const evaluatorOpen = row.waiting === 'Evaluator';
    const held = new Set<{ id: string; name: string }>();
    if (evaluatorOpen) held.add(row.evaluator);
    if (row.approver) held.add(row.approver);
    for (const h of held) {
      const entry = counts.get(h.id) ?? { user_id: h.id, name: h.name, evaluations: 0 };
      entry.evaluations += 1;
      counts.set(h.id, entry);
    }
  }
  return [...counts.values()].sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
}

/** reassignment_plan for Dana Whitfield's work handed to Marcus Bell. */
function plan() {
  const out = [];
  for (const row of OPEN) {
    const movesEvaluator = row.evaluator.id === WHITFIELD.id && row.waiting === 'Evaluator';
    const steps = row.approver?.id === WHITFIELD.id ? [row.waiting] : [];
    if (!movesEvaluator && steps.length === 0) continue;
    out.push({
      evaluation_id: evaluationId(row),
      member_name: row.member.name,
      moves_evaluator: movesEvaluator,
      steps,
      skipped_reason: row.member.id === BELL.id ? 'They are the member being evaluated.' : null,
    });
  }
  out.sort((a, b) => a.member_name.toLowerCase().localeCompare(b.member_name.toLowerCase()));
  return { from_name: WHITFIELD.name, to_name: BELL.name, rows: out };
}

async function mock(page: Page) {
  await page.route('**/api/v1/auth/me', (route) =>
    json(route, {
      ...TEST_USER,
      timezone: ZONE,
      permissions: PERMISSIONS,
      // No second factor and no passkey: the step-up asks for the password.
      mfa_enabled: false,
      passkey_count: 0,
    })
  );
  await page.route('**/api/v1/hours-board/status', (route) => json(route, { enabled: false }));
  await page.route('**/api/v1/organization/modules', (route) =>
    json(route, {
      configured: true,
      enabled_modules: ['events', 'scheduling', 'training', 'reports'],
      module_settings: {},
    })
  );
  await page.route('**/api/v1/users/me/crew', (route) => json(route, { members: [] }));
  await page.route('**/api/v1/integrations/connected', (route) => json(route, []));
  await page.route('**/api/v1/finance/my-budgets/summary', (route) => json(route, { ownsAny: false }));
  await page.route('**/api/v1/training/waivers/requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/meetings/waiver-requests/attention', (route) =>
    json(route, { decides: false, pending: 0 })
  );
  await page.route('**/api/v1/auth/step-up', (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    state.stepUps.push(body);
    if (body.password !== PASSWORD) return json(route, { detail: 'Verification failed', code: 'LB-AUTH-004' }, 400);
    state.steppedUp = true;
    return json(route, { verified: true, valid_for_minutes: 10 });
  });
  await page.route('**/api/v1/evaluations**', (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname.replace(/^.*\/api\/v1/, '');
    const method = req.method();
    if (method === 'POST' && path === `/evaluations/periods/${PERIOD.id}/reassign`) {
      if (!state.steppedUp) {
        state.refused += 1;
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          headers: { 'X-Stepup-Required': 'true' },
          body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
        });
      }
      state.reassigns.push(req.postDataJSON() as Record<string, unknown>);
      state.moved = true;
      return json(route, plan());
    }
    if (method !== 'GET') {
      state.writes.push(`${method} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations') return json(route, rows());
    if (path === '/evaluations/attention') return json(route, { mine: 0, overdue: 0 });
    if (path === '/evaluations/removed') return json(route, []);
    if (path === '/evaluations/periods') return json(route, [PERIOD, LAST_PERIOD]);
    if (path === '/evaluations/draft-options') {
      return json(route, {
        members: MEMBERS,
        evaluators: [OKAFOR, ME, WHITFIELD, BELL],
        periods: [{ id: PERIOD.id, name: PERIOD.name, start_date: PERIOD.start_date, end_date: PERIOD.end_date }],
        templates: [{ id: 'tpl-annual', name: 'Annual Member Evaluation', kind: 'annual' }],
      });
    }
    if (path === `/evaluations/periods/${PERIOD.id}/reassign-options`) return json(route, holders());
    if (path === `/evaluations/periods/${PERIOD.id}/reassign-preview`) {
      state.previews.push(`${url.searchParams.get('from_user_id')}>${url.searchParams.get('to_user_id')}`);
      return json(route, plan());
    }
    state.unmocked.add(`GET ${path}`);
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dr-hand-over-open-work', async ({ page }) => {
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
  const expectedWrites = new Set([
    `POST /api/v1/evaluations/periods/${PERIOD.id}/reassign`,
    'POST /api/v1/auth/step-up',
  ]);
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (path.includes('/api/v1/') && r.method() !== 'GET' && !expectedWrites.has(`${r.method()} ${path}`)) {
      state.writes.push(`${r.method()} ${path}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  await prepare(page);
  await signIn(page, { permissions: PERMISSIONS });
  await mock(page);
  await page.goto('/reports/evaluations/conduct');

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'All evaluations' })).toBeVisible();
  await expect(main.getByRole('link', { name: REYES.name })).toHaveCount(1);
  await settle(page);

  const handOver = main.getByRole('button', { name: 'Hand over work', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Hand over open work' });
  const period = dialog.getByLabel('Review period');
  const from = dialog.getByLabel('Hand over the work of');
  const to = dialog.getByLabel('To', { exact: true });
  const stepUp = page.getByRole('dialog', { name: "Confirm it's you" });
  const reyesRow = main.getByRole('row').filter({ has: page.getByRole('link', { name: REYES.name }) });

  await recordShots(page, '8dr-hand-over-open-work', async (shot) => {
    await shot('hook', async () => {
      await expect(reyesRow.getByRole('cell').nth(2)).toContainText(WHITFIELD.name);
      await centre(page, handOver);
      await page.waitForTimeout(1500);
      await tap(page, handOver);
      await period.waitFor();
      await expect(period.locator('option')).toHaveCount(3);
      await page.waitForTimeout(500);
    });

    await shot('pick', async () => {
      await choose(page, period, PERIOD.id);
      await expect(from).toBeEnabled();
      await expect(from.locator('option')).toHaveText([
        'Choose…',
        'Dana Whitfield (3 evaluations)',
        'Ruth Okafor (2 evaluations)',
      ]);
      await page.waitForTimeout(1200);
      await choose(page, from, WHITFIELD.id);
      await expect(from.locator('option:checked')).toHaveText('Dana Whitfield (3 evaluations)');
      await page.waitForTimeout(1600);
      // The person handing over is not offered as who takes it.
      await expect(to.locator(`option[value="${WHITFIELD.id}"]`)).toHaveCount(0);
      await choose(page, to, BELL.id);
      await expect(to.locator('option:checked')).toHaveText(BELL.name);
      await page.waitForTimeout(800);
    });

    const items = dialog.getByRole('listitem');
    await shot('preview', async () => {
      const previewButton = dialog.getByRole('button', { name: 'Preview', exact: true });
      await tap(page, previewButton);
      await expect(items).toHaveCount(3);
      expect(state.previews).toEqual([`${WHITFIELD.id}>${BELL.id}`]);
      await expect(dialog.getByText(`From ${WHITFIELD.name} to ${BELL.name}.`, { exact: false })).toBeVisible();
      await expect(items.nth(0)).toContainText(REYES.name);
      await expect(items.nth(0)).toContainText('Evaluator');
      await expect(items.nth(1)).toContainText(FONTAINE.name);
      await expect(items.nth(1)).toContainText('Captain approval');
      await centre(page, items.nth(0));
      await page.waitForTimeout(1200);
      expect(state.reassigns).toEqual([]);
    });

    await shot('skipped', async () => {
      await expect(items.nth(2)).toContainText(BELL.name);
      await expect(items.nth(2)).toContainText('Skipped: They are the member being evaluated.');
      await centre(page, items.nth(2));
      await page.waitForTimeout(1500);
    });

    await shot('apply', async () => {
      const apply = dialog.getByRole('button', { name: 'Hand over 2 evaluations', exact: true });
      await centre(page, apply);
      await tap(page, apply);
      await stepUp.waitFor();
      expect(state.refused).toBe(1);
      const field = stepUp.getByLabel('Password', { exact: true });
      await expect(field).toHaveAttribute('type', 'password');
      await tap(page, field);
      await field.pressSequentially(PASSWORD, { delay: 45 });
      await page.waitForTimeout(300);
      await tap(page, stepUp.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ password: PASSWORD }]);
      await expect.poll(() => state.reassigns).toEqual([{ from_user_id: WHITFIELD.id, to_user_id: BELL.id }]);
      await expect(stepUp).toHaveCount(0);
    });

    await shot('done', async () => {
      const summary = dialog.getByText(
        `Handed the work below from ${WHITFIELD.name} to ${BELL.name}. They have been emailed about any step already open.`
      );
      await expect(summary).toBeVisible();
      await centre(page, summary);
      await page.waitForTimeout(1800);
      await tap(page, dialog.getByRole('button', { name: 'Done', exact: true }));
      await expect(dialog).toHaveCount(0);
      await expect(reyesRow.getByRole('cell').nth(2)).toContainText(BELL.name);
      await centre(page, reyesRow);
      await page.waitForTimeout(1500);
    });
  });

  expect(state.reassigns).toEqual([{ from_user_id: WHITFIELD.id, to_user_id: BELL.id }]);
  expect(state.stepUps).toEqual([{ password: PASSWORD }]);
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
