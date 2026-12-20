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
  prepare,
  recordShots,
  settle,
  tap,
  zoneDay,
} from '../../lib/recorder';
import { json } from '../../guides/10-pipelines-01-progress/pipeline';

/**
 * Short 8ED — "Your Ratings Beside Theirs", on a phone, as the evaluator
 * writing a member's annual review.
 *
 * Jordan Reyes submitted a self-evaluation; Pat Delgado, the evaluator, has a
 * saved draft. The page draws Self-evaluation beside the evaluation under the
 * evaluator's form (SelfComparisonPanel, from compareSelfEvaluation): four
 * rated items, two of them Far apart — Teamwork two levels apart on the
 * scale, and Completed required training opposite on meets / does not meet.
 * Show only those leaves those two. The evaluator then rates Teamwork
 * Exceeds expectations and the training item Meets, and the card follows the
 * unsaved draft until it reads "No rated item is far apart." Save draft sends
 * the draft, which the capture checks is exactly those four ratings.
 *
 * comparison_backend.py validates the form as TemplateDefinition, both parts
 * as PartContent with the backend's own shape_errors, every detail served as
 * EvaluationDetail and every saved body as PartWrite. The only write allowed
 * is that one PUT. Every GET the signIn fixtures' catch-all answers with `{}`
 * is recorded and fails the capture. Every name is invented.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.conduct'];
const VIEWER = { ...TEST_USER, first_name: 'Pat', last_name: 'Delgado', full_name: 'Pat Delgado' };

const YEAR = String(zoneDay(0).getUTCFullYear());
const NEXT = String(zoneDay(0).getUTCFullYear() + 1);

const MEMBER = { id: 'u-reyes', name: 'Jordan Reyes' };
const EVALUATOR = { id: TEST_USER.id, name: 'Pat Delgado' };
const ID = `ev-${YEAR}-reyes`;

const LEVELS = [
  { value: 1, label: 'Unsatisfactory' },
  { value: 2, label: 'Needs improvement' },
  { value: 3, label: 'Meets expectations' },
  { value: 4, label: 'Exceeds expectations' },
  { value: 5, label: 'Outstanding' },
];
const scale = (key: string, label: string) => ({ key, label, tool: 'labeled_scale', levels: LEVELS, comment: 'none' });

const FORM = {
  overall_mode: 'none',
  sections: [
    {
      key: 'performance',
      title: 'Performance',
      items: [
        scale('equipment', 'Knowledge of equipment'),
        scale('teamwork', 'Teamwork'),
        scale('fitness', 'Physical fitness'),
        { key: 'training', label: 'Completed required training', tool: 'meets', comment: 'none' },
      ],
    },
  ],
};

type Content = { answers: Record<string, { rating: number; na?: boolean }> };
const ratings = (equipment: number, teamwork: number, fitness: number, training: number): Content => ({
  answers: {
    equipment: { rating: equipment },
    teamwork: { rating: teamwork },
    fitness: { rating: fitness },
    training: { rating: training },
  },
});

const SELF = ratings(4, 5, 3, 1);
const DRAFT = ratings(4, 3, 2, 0);
// A tap on a level sends `na: false` with it (EvaluationForm's radio).
const REVISED: Content = {
  answers: { ...DRAFT.answers, teamwork: { rating: 4, na: false }, training: { rating: 1, na: false } },
};

const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
const helper = join(VIDEO_ROOT, 'shorts', '8ed-self-evaluation-beside', 'comparison_backend.py');
const ask = <T>(...request: unknown[]): T =>
  JSON.parse(execFileSync(python, ['-I', helper], { input: JSON.stringify(request), encoding: 'utf8' })) as T;

const state = {
  served: [] as [string, unknown][],
  saved: [] as unknown[],
  writes: [] as string[],
  unmocked: new Set<string>(),
};

async function mock(page: Page) {
  const form = ask<{ definition: unknown; problems: string[] }>('form', FORM, SELF, DRAFT);
  expect(form.problems).toEqual([]);
  let evaluator: Content = DRAFT;

  const detail = () => ({
    id: ID,
    member: MEMBER,
    evaluator: EVALUATOR,
    period_id: `per-${YEAR}`,
    period_name: `${YEAR} annual reviews`,
    period_start: `${YEAR}-01-01`,
    period_end: `${YEAR}-12-31`,
    template_name: 'Annual Member Evaluation',
    kind: 'annual',
    status: 'in_progress',
    current_step: 'evaluator',
    current_step_due: `${NEXT}-01-31`,
    created_at: `${YEAR}-11-02T15:00:00Z`,
    coverage_start: `${YEAR}-01-01`,
    coverage_end: `${YEAR}-12-31`,
    excluded_ranges: [],
    includes_officer_sections: false,
    definition: form.definition,
    overall_levels: LEVELS,
    steps: [
      {
        key: 'self',
        type: 'self_evaluation',
        label: 'Self-evaluation',
        order: 0,
        status: 'completed',
        due_date: `${YEAR}-12-15`,
        completed_at: `${YEAR}-12-10T21:00:00Z`,
        assignee: null,
      },
      {
        key: 'evaluator',
        type: 'evaluator',
        label: 'Evaluator',
        order: 1,
        status: 'open',
        due_date: `${NEXT}-01-31`,
        completed_at: null,
        assignee: null,
      },
      {
        key: 'member_ack',
        type: 'member_acknowledgement',
        label: 'Member acknowledgement',
        order: 2,
        status: 'pending',
        due_date: `${NEXT}-02-28`,
        completed_at: null,
        assignee: null,
      },
    ],
    data: {},
    sources: [],
    suggested_scores: {},
    suggested_ranges: {},
    scoring_bands: {},
    data_taken_at: `${YEAR}-11-02T15:00:00Z`,
    parts: [
      {
        kind: 'self_evaluation',
        status: 'submitted',
        content: SELF,
        submitted_at: `${YEAR}-12-10T21:00:00Z`,
        updated_at: `${YEAR}-12-10T21:00:00Z`,
      },
      {
        kind: 'evaluator',
        status: 'draft',
        content: evaluator,
        submitted_at: null,
        updated_at: `${YEAR}-12-16T18:00:00Z`,
      },
    ],
    weighted_overall: null,
    grades: null,
    signatures: [],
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
      is_evaluator: true,
      reads_content: true,
      can_edit_self_evaluation: false,
      can_edit_evaluation: true,
      can_refresh_data: false,
      can_calibrate: false,
      can_sign: null,
      can_delete: false,
      can_amend: false,
      can_assign_steps: false,
      can_respond: false,
    },
  });

  const serve = (route: Route) => {
    const body = detail();
    state.served.push(['EvaluationDetail', body]);
    return json(route, body);
  };

  await page.route('**/api/v1/auth/me', (route) => json(route, { ...VIEWER, permissions: PERMISSIONS }));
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
  await page.route('**/api/v1/evaluations**', (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    if (req.method() === 'PUT' && path === `/evaluations/${ID}/parts/evaluator`) {
      const body = req.postDataJSON() as { content: Content };
      state.saved.push(body);
      evaluator = body.content;
      return serve(route);
    }
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations/attention') return json(route, { mine: 1, overdue: 0 });
    if (path === `/evaluations/${ID}`) return serve(route);
    return json(route, { detail: 'Not found' }, 404);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8ed-self-evaluation-beside', async ({ page }) => {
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
  page.on('request', (r) => {
    if (r.url().includes('/api/v1/') && r.method() !== 'GET' && !r.url().includes(`/evaluations/${ID}/parts/`)) {
      state.writes.push(`${r.method()} ${new URL(r.url()).pathname}`);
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

  const main = page.getByRole('main');
  const card = main.getByRole('region', { name: 'Self-evaluation beside the evaluation' });
  const rows = card.getByRole('listitem');
  const row = (label: string) => rows.filter({ hasText: new RegExp(`^${label}(Far apart)?Self: `) });
  const summary = card.locator('p').first();
  const onlyThose = card.getByRole('checkbox', { name: 'Show only those' });
  const level = (item: string, label: string) =>
    main
      .getByRole('radiogroup', { name: `${item} rating` })
      .locator('label')
      .filter({ hasText: new RegExp(`^${label}$`) });

  await page.goto(`/reports/evaluations/${ID}`);
  await expect(main.getByRole('heading', { level: 1, name: MEMBER.name })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Your evaluation' })).toBeVisible();
  await expect(rows).toHaveCount(4);
  await settle(page);

  await recordShots(page, '8ed-self-evaluation-beside', async (shot) => {
    await shot('hook', async () => {
      await expect(main.getByText(`Annual Member Evaluation · ${YEAR} annual reviews`, { exact: false })).toBeVisible();
      await page.waitForTimeout(3000);
    });

    await shot('card', async () => {
      await centre(page, card);
      await expect(row('Knowledge of equipment')).toHaveText(
        'Knowledge of equipmentSelf: Exceeds expectationsEvaluator: Exceeds expectations'
      );
      await page.waitForTimeout(2500);
    });

    await shot('far', async () => {
      await expect(row('Teamwork')).toHaveText('TeamworkFar apartSelf: OutstandingEvaluator: Meets expectations');
      await expect(row('Physical fitness')).toHaveText(
        'Physical fitnessSelf: Meets expectationsEvaluator: Needs improvement'
      );
      await expect(row('Completed required training')).toHaveText(
        'Completed required trainingFar apartSelf: MeetsEvaluator: Does not meet'
      );
      await centre(page, row('Physical fitness'));
      await page.waitForTimeout(3000);
    });

    await shot('only', async () => {
      await expect(summary).toHaveText('2 items are 2 or more levels apart, or opposite on meets / does not meet.');
      await centre(page, card);
      await tap(page, onlyThose);
      await expect(rows).toHaveCount(2);
      await expect(card.getByText('Far apart', { exact: true })).toHaveCount(2);
      await page.waitForTimeout(2000);
    });

    await shot('live', async () => {
      // Untick first: the toggle goes away once nothing is far apart.
      await tap(page, onlyThose);
      await expect(rows).toHaveCount(4);
      await tap(page, level('Teamwork', 'Exceeds expectations'));
      await tap(page, level('Completed required training', 'Meets'));
      await expect(main.getByText('Unsaved changes')).toBeVisible();
      await centre(page, card);
      await expect(row('Teamwork')).toHaveText('TeamworkSelf: OutstandingEvaluator: Exceeds expectations');
      await page.waitForTimeout(1500);
    });

    await shot('none', async () => {
      await expect(summary).toHaveText('No rated item is far apart.');
      await expect(onlyThose).toHaveCount(0);
      await expect(card.getByText('Far apart', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(1500);
      await tap(page, main.getByRole('button', { name: 'Save draft' }));
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
      await expect(main.getByText('All changes saved')).toBeVisible();
      await page.waitForTimeout(1000);
    });

    await shot('member', async () => {
      await centre(page, card);
      await expect(row('Completed required training')).toHaveText(
        'Completed required trainingSelf: MeetsEvaluator: Meets'
      );
      await page.waitForTimeout(2500);
    });
  });

  // The one write: the evaluator's draft, the four ratings as revised.
  expect(state.saved).toEqual([{ content: REVISED }]);
  const checked = ask<{ problems: string[] }>('check', FORM, [
    ...state.served,
    ...state.saved.map((body) => ['PartWrite', body]),
  ]);
  expect(checked.problems).toEqual([]);
  expect(state.writes).toEqual([]);
  await expect(page.locator('body')).not.toContainText(DEV_SERVER);
  expect([...state.unmocked]).toEqual([]);
});
