import { execFileSync } from 'node:child_process';
import { join } from 'node:path';

import { expect, test, type Page, type Route } from '@playwright/test';

import { TEST_USER, signIn } from '../../../frontend/src/e2e/helpers';
import {
  DEV_SERVER,
  SCALE,
  SCREEN,
  VIDEO_ROOT,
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
 * Short 8DW — "When the Only Captain Wrote the Review", on a phone, as an
 * evaluations manager (evaluations.manage, with evaluations.view_all, as a
 * Chief usually holds both; manage alone does not read the evaluation's
 * content) who is neither the member nor the evaluator.
 *
 * Dana Whitfield, the department's only Captain, wrote Jordan Reyes's annual
 * review and submitted it. Ruth Okafor signed the Lieutenant approval, so the
 * Captain approval is open, and its only position holder is its own
 * evaluator, whom the server refuses. On the evaluation's Steps card the
 * Captain approval shows Assign. Who takes "Captain approval" reads GET
 * .../steps/captain_approval/assignee-candidates, answered with the roster
 * less whoever EvaluationService._excluded_from names for that step (the
 * member, the evaluator and Ruth Okafor, who signed the other approval), as
 * assign_backend.py works it out. Marcus Bell is chosen and Assign tapped.
 *
 * The first PUT .../assignee is answered the way require_stepup answers an
 * unconfirmed session (403, LB-AUTH-013). The manager has no second factor,
 * so Confirm it's you asks for the password; an invented one is typed (shown
 * as dots), POST /auth/step-up is asserted to carry it, and the repeated PUT
 * to carry { assignee_id: "u-bell" }. The step then reads Assigned to Marcus
 * Bell, with Change. Change, No one named and Hand back send a second PUT,
 * asserted to carry { assignee_id: null } (the session is still confirmed, so
 * no second prompt), and the step returns to Assign.
 *
 * Every body served and every request body is checked against its schema
 * (EvaluationDetail, AssigneeCandidates, StepAssignment). Every GET the
 * signIn fixtures' catch-all answers with `{}` is recorded and fails the
 * capture. Every name is invented.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.manage', 'evaluations.view_all'];
const PASSWORD = 'example-only-passphrase';

const YEAR = zoneDay(0).getUTCFullYear();
const THIS = String(YEAR);

const person = (id: string, name: string) => ({ id, name });
const REYES = person('u-reyes', 'Jordan Reyes');
const WHITFIELD = person('u-whitfield', 'Dana Whitfield');
const OKAFOR = person('u-okafor', 'Ruth Okafor');
const BELL = person('u-bell', 'Marcus Bell');
const FONTAINE = person('u-fontaine', 'Lena Fontaine');
const MARSH = person('u-marsh', 'Theo Marsh');
const ME = person(TEST_USER.id, `${TEST_USER.first_name} ${TEST_USER.last_name}`);
const ROSTER = [REYES, WHITFIELD, OKAFOR, BELL, FONTAINE, MARSH, ME];

const EVALUATION_ID = 'ev-reyes';
const STEP_KEY = 'captain_approval';

const FORM = {
  overall_mode: 'evaluator',
  sections: [
    {
      key: 'year',
      title: 'The year',
      items: [{ key: 'summary', label: 'Summary of the year', tool: 'narrative', comment: 'none' }],
    },
  ],
};
const CONTENT = {
  answers: { summary: { text: 'Took over the station 2 pump checks and kept them on schedule all year.' } },
  overall_rating: 4,
  overall_comment: 'Ready to start driver training in the spring.',
};
const LEVELS = [
  { value: 1, label: 'Unsatisfactory' },
  { value: 2, label: 'Needs improvement' },
  { value: 3, label: 'Meets expectations' },
  { value: 4, label: 'Exceeds expectations' },
  { value: 5, label: 'Outstanding' },
];

const SUBMITTED = `${THIS}-11-20T16:00:00Z`;
const LT_SIGNED = `${THIS}-11-24T15:00:00Z`;

/** The steps as stored: who completed each is what the exclusion reads. */
const STEPS = [
  { key: 'evaluator', type: 'evaluator', label: 'Evaluator', status: 'completed', by: WHITFIELD.id },
  { key: 'lt_approval', type: 'approval', label: 'Lieutenant approval', status: 'completed', by: OKAFOR.id },
  { key: STEP_KEY, type: 'approval', label: 'Captain approval', status: 'open', by: null },
  { key: 'member_ack', type: 'member_acknowledgement', label: 'Member acknowledgement', status: 'pending', by: null },
];

const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
const helper = join(VIDEO_ROOT, 'shorts', '8dw-naming-who-takes-a-step', 'assign_backend.py');
const ask = <T>(...request: unknown[]): T =>
  JSON.parse(execFileSync(python, ['-I', helper], { input: JSON.stringify(request), encoding: 'utf8' })) as T;

const state = {
  steppedUp: false,
  refused: 0,
  assignee: null as { id: string; name: string } | null,
  candidateReads: [] as string[],
  stepUps: [] as Record<string, unknown>[],
  assigns: [] as Record<string, unknown>[],
  served: [] as [string, unknown][],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  const prepared = ask<{ definition: unknown; grades: unknown }>('prepare', FORM, CONTENT);
  const candidates = ask<{ id: string; name: string }[]>(
    'candidates',
    ROSTER.map((p) => [p.id, p.name]),
    { member_id: REYES.id, evaluator_id: WHITFIELD.id },
    STEPS.map((s) => ({ step_key: s.key, step_type: s.type, status: s.status, completed_by: s.by })),
    STEP_KEY
  );
  // The member, the evaluator, and whoever signed the other approval.
  expect(candidates.map((c) => c.name)).toEqual(['Alex Tester', 'Lena Fontaine', 'Marcus Bell', 'Theo Marsh']);

  const detail = () => ({
    id: EVALUATION_ID,
    member: REYES,
    evaluator: WHITFIELD,
    period_id: 'per-this',
    period_name: `${THIS} annual reviews`,
    period_start: `${THIS}-01-01`,
    period_end: `${THIS}-12-31`,
    template_name: 'Annual Member Evaluation',
    kind: 'annual',
    status: 'in_progress',
    current_step: 'Captain approval',
    current_step_due: `${THIS}-12-31`,
    created_at: `${THIS}-01-02T15:00:00Z`,
    coverage_start: `${THIS}-01-01`,
    coverage_end: `${THIS}-12-31`,
    excluded_ranges: [],
    includes_officer_sections: false,
    definition: prepared.definition,
    overall_levels: LEVELS,
    steps: STEPS.map((step, order) => ({
      key: step.key,
      type: step.type,
      label: step.label,
      order,
      status: step.status,
      due_date: step.key === STEP_KEY ? `${THIS}-12-31` : step.key === 'member_ack' ? `${THIS}-12-31` : null,
      completed_at: step.key === 'evaluator' ? SUBMITTED : step.key === 'lt_approval' ? LT_SIGNED : null,
      assignee: step.key === STEP_KEY ? state.assignee : null,
    })),
    data: {},
    sources: [],
    suggested_scores: {},
    suggested_ranges: {},
    scoring_bands: {},
    data_taken_at: SUBMITTED,
    parts: [
      { kind: 'evaluator', status: 'submitted', content: CONTENT, submitted_at: SUBMITTED, updated_at: SUBMITTED },
    ],
    weighted_overall: null,
    grades: prepared.grades,
    signatures: [
      {
        step_key: 'evaluator',
        label: 'Evaluator',
        signed_name: WHITFIELD.name,
        disposition: 'signed',
        signed_at: SUBMITTED,
      },
      {
        step_key: 'lt_approval',
        label: 'Lieutenant approval',
        signed_name: OKAFOR.name,
        disposition: 'signed',
        signed_at: LT_SIGNED,
      },
    ],
    document_available: false,
    revision: 1,
    amendments: [],
    response_due: null,
    response_document_available: false,
    calibration_flags: [],
    previous_review: null,
    goals_under_review: null,
    viewer: {
      is_member: false,
      is_evaluator: false,
      can_edit_self_evaluation: false,
      can_edit_evaluation: false,
      can_refresh_data: false,
      can_calibrate: false,
      can_sign: null,
      can_delete: false,
      can_amend: false,
      can_assign_steps: true,
      can_respond: false,
    },
  });

  const serve = (route: Route, schema: string, body: unknown) => {
    state.served.push([schema, body]);
    return json(route, body);
  };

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
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const method = req.method();
    if (method === 'PUT' && path === `/evaluations/${EVALUATION_ID}/steps/${STEP_KEY}/assignee`) {
      if (!state.steppedUp) {
        state.refused += 1;
        return route.fulfill({
          status: 403,
          contentType: 'application/json',
          headers: { 'X-Stepup-Required': 'true' },
          body: JSON.stringify({ detail: 'Please confirm your identity to continue.', code: 'LB-AUTH-013' }),
        });
      }
      const body = req.postDataJSON() as { assignee_id: string | null };
      state.assigns.push(body);
      state.served.push(['StepAssignment', body]);
      const named = candidates.find((c) => c.id === body.assignee_id);
      if (body.assignee_id && !named) return json(route, { detail: 'Not a candidate' }, 400);
      state.assignee = named ?? null;
      return serve(route, 'EvaluationDetail', detail());
    }
    if (method !== 'GET') {
      state.writes.push(`${method} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations/attention') return json(route, { mine: 0, overdue: 0 });
    if (path === `/evaluations/${EVALUATION_ID}`) return serve(route, 'EvaluationDetail', detail());
    if (path === `/evaluations/${EVALUATION_ID}/history`) return json(route, []);
    if (path === `/evaluations/${EVALUATION_ID}/steps/${STEP_KEY}/assignee-candidates`) {
      state.candidateReads.push(STEP_KEY);
      return serve(route, 'AssigneeCandidates', { candidates });
    }
    state.unmocked.add(`GET ${path}`);
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8dw-naming-who-takes-a-step', async ({ page }) => {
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
    `PUT /api/v1/evaluations/${EVALUATION_ID}/steps/${STEP_KEY}/assignee`,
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
  await page.goto(`/reports/evaluations/${EVALUATION_ID}`);

  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: REYES.name })).toBeVisible();
  await settle(page);

  const steps = main.getByRole('region', { name: 'Steps' });
  const captain = steps.getByRole('listitem').filter({ hasText: 'Captain approval' });
  const assign = steps.getByRole('button', { name: 'Assign Captain approval', exact: true });
  const change = steps.getByRole('button', { name: 'Change who takes Captain approval', exact: true });
  const dialog = page.getByRole('dialog', { name: 'Who takes “Captain approval”' });
  const completedBy = dialog.getByLabel('Completed by');
  const stepUp = page.getByRole('dialog', { name: "Confirm it's you" });

  await recordShots(page, '8dw-naming-who-takes-a-step', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText(`Annual Member Evaluation · ${THIS} annual reviews`)).toBeVisible();
      await page.waitForTimeout(2200);
      await centre(page, steps);
      await expect(captain).toContainText('In progress');
      await page.waitForTimeout(2200);
    });

    await shot('steps', async () => {
      // Done steps and the member's acknowledgement are not offered.
      await expect(steps.getByRole('button')).toHaveCount(1);
      await page.waitForTimeout(1800);
      await tap(page, assign);
      await completedBy.waitFor();
      await expect(completedBy.locator('option')).toHaveCount(5);
      await page.waitForTimeout(600);
    });

    await shot('dialog', async () => {
      await expect(
        dialog.getByText(
          "The person you name is the only one who can complete this step on this evaluation, in place of the holders of the step's position."
        )
      ).toBeVisible();
      await page.waitForTimeout(3500);
    });

    await shot('list', async () => {
      await expect(
        dialog.getByText('The member and the evaluator cannot be named, and nobody signs two approvals', {
          exact: false,
        })
      ).toBeVisible();
      await expect(completedBy.locator('option')).toHaveText([
        "No one named: the holders of the step's position",
        'Alex Tester',
        'Lena Fontaine',
        'Marcus Bell',
        'Theo Marsh',
      ]);
      // Nothing chosen yet: the button reads Hand back and is greyed.
      await expect(dialog.getByRole('button', { name: 'Hand back', exact: true })).toBeDisabled();
      await page.waitForTimeout(3500);
    });

    await shot('assign', async () => {
      await choose(page, completedBy, BELL.id);
      await expect(completedBy.locator('option:checked')).toHaveText(BELL.name);
      await page.waitForTimeout(700);
      await tap(page, dialog.getByRole('button', { name: 'Assign', exact: true }));
      await stepUp.waitFor();
      expect(state.refused).toBe(1);
      const field = stepUp.getByLabel('Password', { exact: true });
      await expect(field).toHaveAttribute('type', 'password');
      await tap(page, field);
      await field.pressSequentially(PASSWORD, { delay: 45 });
      await page.waitForTimeout(300);
      await tap(page, stepUp.getByRole('button', { name: 'Confirm', exact: true }));
      await expect.poll(() => state.stepUps).toEqual([{ password: PASSWORD }]);
      await expect.poll(() => state.assigns).toEqual([{ assignee_id: BELL.id }]);
      await expect(stepUp).toHaveCount(0);
      await expect(dialog).toHaveCount(0);
    });

    await shot('done', async () => {
      await expect(captain).toContainText(`Assigned to ${BELL.name}`);
      await expect(change).toBeVisible();
      await centre(page, captain);
      await page.waitForTimeout(4000);
    });

    await shot('back', async () => {
      await tap(page, change);
      await expect(completedBy.locator('option:checked')).toHaveText(BELL.name);
      await page.waitForTimeout(900);
      await choose(page, completedBy, '');
      const handBack = dialog.getByRole('button', { name: 'Hand back', exact: true });
      await expect(handBack).toBeEnabled();
      await page.waitForTimeout(700);
      await tap(page, handBack);
      await expect.poll(() => state.assigns).toEqual([{ assignee_id: BELL.id }, { assignee_id: null }]);
      await expect(dialog).toHaveCount(0);
      await expect(captain).not.toContainText('Assigned to');
      await expect(assign).toBeVisible();
      await centre(page, captain);
      await page.waitForTimeout(1800);
    });
  });

  expect(state.assigns).toEqual([{ assignee_id: BELL.id }, { assignee_id: null }]);
  expect(state.stepUps).toEqual([{ password: PASSWORD }]);
  expect(state.refused).toBe(1);
  expect(state.candidateReads.length).toBeGreaterThan(0);
  const checked = ask<{ problems: string[] }>('check', state.served);
  expect(checked.problems).toEqual([]);
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
