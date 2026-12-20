import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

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
 * Short 8DO — "Set Goals, Each With Its Own Date", on a phone, as the
 * evaluator of one member's annual review.
 *
 * The form is the annual starter's closing pair, Strengths and Goals for the
 * coming year (the starter's own labels and help text), on a form with no
 * overall grade, so the only thing between the evaluator and Submit is the
 * Goals item. The evaluator's draft is already saved with Strengths written
 * and no goal, and the member has submitted their self-evaluation, so the
 * evaluator is not held for it.
 *
 * Every answer about the content is the backend's own, through
 * goals_backend.py: the form is validated as TemplateDefinition, a save runs
 * save_part's checks and stores what as_goal_list keeps, a submit runs
 * submit_part's checks over the saved part and words the refusal the way the
 * endpoint does, and every detail or submit body served is checked against
 * the response schema it stands in for. The capture asserts the PUT carries
 * the two goals as typed (the third was removed before saving), and that the
 * only writes are that PUT and the two submits. Every GET the signIn
 * fixtures' catch-all would answer with `{}` is recorded and fails the
 * capture. Every name is invented.
 */

const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.conduct'];

const YEAR = zoneDay(0).getUTCFullYear();
const NEXT = String(YEAR + 1);
const PERIOD = {
  id: 'per-this',
  name: `${String(YEAR)} annual reviews`,
  start: `${String(YEAR)}-01-01`,
  end: `${String(YEAR)}-12-31`,
};
const MEMBER = { id: 'u-ortiz', name: 'Sam Ortiz' };
const EVALUATOR = { id: TEST_USER.id, name: `${TEST_USER.first_name} ${TEST_USER.last_name}` };
const EVALUATION_ID = 'ev-this-u-ortiz';
const DRAFTED = `${String(YEAR)}-12-01T15:00:00Z`;

const ITEM = 'Goals for the coming year';
const FORM = {
  overall_mode: 'none',
  sections: [
    {
      key: 'development',
      title: 'Development',
      items: [
        {
          key: 'strengths',
          label: 'Strengths',
          help_text: 'What the member does especially well.',
          tool: 'narrative',
          comment: 'none',
        },
        {
          key: 'goals',
          label: ITEM,
          help_text: 'Specific goals, agreed with the member.',
          tool: 'goals',
          comment: 'none',
          // Goals are agreed in the review, not proposed in the self-evaluation.
          include_in_self_evaluation: false,
        },
      ],
    },
  ],
};

const STRENGTHS = 'Calm on the fireground, and always first to help a newer member with their gear.';
const OWN_STRENGTHS = 'Getting faster on hose deployment.';
const GOALS = [
  { text: 'Earn Driver Operator certification.', target: `${NEXT}-06-30`, shown: `Jun 30, ${NEXT}` },
  { text: 'Lead two hose drills.', target: null, shown: null },
];
const REMOVED = 'Mentor a recruit.';

interface Content {
  answers: Record<string, { text?: string | null; goals?: { id: string; text: string; target_date: string | null }[] }>;
}

/**
 * goals_backend.py, started once: it answers as the backend does, one JSON
 * line per request. Importing the backend takes seconds, so a process per
 * save would leave the page waiting on camera.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting: ((line: string) => void)[] = [];
  private stderr = '';
  readonly ready: Promise<unknown>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    const script = join(VIDEO_ROOT, 'shorts', '8do-setting-goals', 'goals_backend.py');
    this.child = spawn(python, ['-I', script]);
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-4000);
    });
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', (line) =>
      this.waiting.shift()?.(line)
    );
    this.ready = this.next();
  }

  private next(): Promise<unknown> {
    return new Promise((resolve, reject) => {
      this.child.once('exit', (code) => reject(new Error(`goals_backend.py exited (${code}): ${this.stderr}`)));
      this.waiting.push((line) => resolve(JSON.parse(line)));
    });
  }

  async ask<T>(...request: unknown[]): Promise<T> {
    await this.ready;
    const answer = this.next();
    this.child.stdin.write(`${JSON.stringify(request)}\n`);
    return (await answer) as T;
  }

  stop() {
    this.child.kill();
  }
}

interface Form {
  definition: unknown;
  workflow: { steps: { key: string; type: string; label: string; due_days: number }[] };
}

const state = {
  saved: null as Content | null,
  submitted: false,
  puts: [] as Content[],
  submits: [] as number[],
  writes: [] as string[],
  problems: [] as string[],
  unmocked: new Set<string>(),
};

const after = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function mock(page: Page, backend: Backend) {
  const form = await backend.ask<Form>('form', FORM);
  const first = await backend.ask<{ status: number; content: Content }>('save', form.definition, {
    answers: { strengths: { text: STRENGTHS } },
  });
  state.saved = first.content;
  const own = await backend.ask<{ status: number; content: Content }>('save', form.definition, {
    answers: { strengths: { text: OWN_STRENGTHS } },
  });

  const detail = () => {
    const done = state.submitted;
    const stepStatus = (type: string) => {
      if (type === 'self_evaluation') return 'completed';
      if (type === 'evaluator') return done ? 'completed' : 'open';
      return done ? 'open' : 'pending';
    };
    return {
      id: EVALUATION_ID,
      member: MEMBER,
      evaluator: EVALUATOR,
      period_id: PERIOD.id,
      period_name: PERIOD.name,
      period_start: PERIOD.start,
      period_end: PERIOD.end,
      template_name: 'Annual Member Evaluation',
      kind: 'annual',
      status: 'in_progress',
      current_step: done ? 'Member acknowledgement' : 'Evaluator',
      current_step_due: after(PERIOD.end, done ? 58 : 30),
      created_at: DRAFTED,
      coverage_start: PERIOD.start,
      coverage_end: PERIOD.end,
      excluded_ranges: [],
      includes_officer_sections: false,
      definition: form.definition,
      overall_levels: [],
      steps: form.workflow.steps.map((step, order) => ({
        key: step.key,
        type: step.type,
        label: step.label,
        order,
        status: stepStatus(step.type),
        due_date: after(PERIOD.end, step.due_days),
        completed_at:
          step.type === 'self_evaluation'
            ? `${String(YEAR)}-12-08T19:00:00Z`
            : step.type === 'evaluator' && done
              ? new Date().toISOString()
              : null,
        assignee: null,
      })),
      data: {},
      sources: [],
      suggested_scores: {},
      suggested_ranges: {},
      scoring_bands: {},
      data_taken_at: DRAFTED,
      parts: [
        {
          kind: 'evaluator',
          status: done ? 'submitted' : 'draft',
          content: state.saved,
          submitted_at: done ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        },
        {
          kind: 'self_evaluation',
          status: 'submitted',
          content: own.content,
          submitted_at: `${String(YEAR)}-12-08T19:00:00Z`,
          updated_at: `${String(YEAR)}-12-08T19:00:00Z`,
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
        can_edit_self_evaluation: false,
        can_edit_evaluation: !done,
        can_refresh_data: false,
        can_calibrate: false,
        can_sign: null,
        can_delete: false,
        can_amend: false,
        can_assign_steps: false,
        can_respond: false,
      },
    };
  };

  const serve = async (route: Route, schema: string, body: unknown, status = 200) => {
    const checked = await backend.ask<{ problems: string[] }>('check', schema, body);
    for (const problem of checked.problems) state.problems.push(`${schema}: ${problem}`);
    return json(route, body, status);
  };

  await page.route('**/api/v1/auth/me', (route) => json(route, { ...TEST_USER, permissions: PERMISSIONS }));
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
  await page.route('**/api/v1/evaluations**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    const method = req.method();
    if (method === 'GET') {
      if (path === `/evaluations/${EVALUATION_ID}`) return serve(route, 'EvaluationDetail', detail());
      if (path === '/evaluations/attention') return json(route, { mine: 1, overdue: 0 });
      return json(route, { detail: 'Not found' }, 404);
    }
    if (method === 'PUT' && path === `/evaluations/${EVALUATION_ID}/parts/evaluator`) {
      const body = req.postDataJSON() as { content: Content };
      state.puts.push(body.content);
      const saved = await backend.ask<{ status: number; content?: Content; detail?: string }>(
        'save',
        form.definition,
        body.content
      );
      if (saved.status !== 200 || !saved.content) return json(route, { detail: saved.detail }, saved.status);
      state.saved = saved.content;
      return serve(route, 'EvaluationDetail', detail());
    }
    if (method === 'POST' && path === `/evaluations/${EVALUATION_ID}/parts/evaluator/submit`) {
      const result = await backend.ask<{ status: number; detail?: string }>('submit', form.definition, state.saved);
      state.submits.push(result.status);
      if (result.status !== 200) return json(route, { detail: result.detail }, result.status);
      state.submitted = true;
      return serve(route, 'SubmitResult', { outcome: 'submitted', evaluation: detail() });
    }
    state.writes.push(`${method} ${path}`);
    return json(route, { detail: 'unexpected' }, 405);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test('capture 8do-setting-goals', async ({ page }) => {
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
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });
  const expectedWrites = new Set([
    `PUT /evaluations/${EVALUATION_ID}/parts/evaluator`,
    `POST /evaluations/${EVALUATION_ID}/parts/evaluator/submit`,
  ]);
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname;
    if (!path.includes('/api/v1/') || r.method() === 'GET') return;
    const write = `${r.method()} ${path.replace(/^.*\/api\/v1/, '')}`;
    if (!expectedWrites.has(write)) state.writes.push(write);
  });

  const backend = new Backend();
  await backend.ready;
  try {
    await prepare(page);
    await signIn(page, { permissions: PERMISSIONS });
    await mock(page, backend);

    const main = page.getByRole('main');
    const item = main.getByRole('group', { name: ITEM });
    const addGoal = item.getByRole('button', { name: 'Add a goal' });
    const goalBox = (n: number) => item.getByLabel(`Goal ${String(n)}`, { exact: true });
    const goalDate = (n: number) => item.getByLabel(`Target date for goal ${String(n)} (optional)`);
    const submit = main.getByRole('button', { name: 'Submit', exact: true });
    const confirm = page.getByRole('dialog', { name: 'Submit the evaluation?' });
    const refusal = `Fix the following: Set at least one goal in '${ITEM}'.`;

    await page.goto(`/reports/evaluations/${EVALUATION_ID}`);
    await expect(main.getByRole('heading', { level: 1, name: MEMBER.name })).toBeVisible();
    await expect(main.getByRole('heading', { name: 'Your evaluation' })).toBeVisible();
    await expect(main.getByLabel('Strengths', { exact: true })).toHaveValue(STRENGTHS);
    await expect(item.getByRole('textbox')).toHaveCount(0);
    await settle(page);
    await centre(page, item);

    await recordShots(page, '8do-setting-goals', async (shot) => {
      await shot('hook', async () => {
        await expect(item.getByText('Specific goals, agreed with the member.')).toBeVisible();
        await expect(addGoal).toBeVisible();
        await page.waitForTimeout(2500);
      });

      await shot('refused', async () => {
        await tap(page, submit);
        await expect(confirm).toBeVisible();
        await page.waitForTimeout(700);
        await tap(page, confirm.getByRole('button', { name: 'Submit', exact: true }));
        await expect(page.getByText(refusal, { exact: true })).toBeVisible();
        expect(state.submits).toEqual([400]);
        await page.waitForTimeout(1200);
        // An error notice stays until it is closed.
        await tap(page, page.getByRole('button', { name: 'Close this notice' }));
        await expect(page.getByText(refusal, { exact: true })).toHaveCount(0);
        await expect(addGoal).toBeInViewport();
      });

      await shot('first', async () => {
        await tap(page, addGoal);
        await expect(goalBox(1)).toBeVisible();
        await tap(page, goalBox(1));
        await goalBox(1).pressSequentially(GOALS[0]?.text ?? '', { delay: 35 });
        await page.waitForTimeout(500);
      });

      await shot('date', async () => {
        await centre(page, goalDate(1));
        await tap(page, goalDate(1));
        await goalDate(1).fill(GOALS[0]?.target ?? '');
        await expect(goalDate(1)).toHaveValue(GOALS[0]?.target ?? '');
        await page.waitForTimeout(800);
      });

      await shot('second', async () => {
        await tap(page, addGoal);
        await expect(goalBox(2)).toBeVisible();
        await tap(page, goalBox(2));
        await goalBox(2).pressSequentially(GOALS[1]?.text ?? '', { delay: 20 });
        await page.waitForTimeout(300);
        await tap(page, addGoal);
        await tap(page, goalBox(3));
        await goalBox(3).pressSequentially(REMOVED, { delay: 20 });
      });

      await shot('remove', async () => {
        const remove = item.getByRole('button', { name: 'Remove goal 3' });
        await centre(page, remove);
        await tap(page, remove);
        await expect(goalBox(3)).toHaveCount(0);
        await expect(item.getByRole('button', { name: /^Remove goal/ })).toHaveCount(2);
        await page.waitForTimeout(800);
      });

      await shot('submit', async () => {
        await tap(page, main.getByRole('button', { name: 'Save draft' }));
        await expect(main.getByText('All changes saved')).toBeVisible();
        // Each goal as typed, the removed one gone and the dateless one null.
        expect(state.puts).toHaveLength(1);
        expect(state.puts[0]?.answers['goals']).toEqual({
          goals: GOALS.map((goal, i) => ({ id: `goal-${String(i + 1)}`, text: goal.text, target_date: goal.target })),
          text: null,
        });
        expect(state.puts[0]?.answers['strengths']?.text).toBe(STRENGTHS);
        await page.waitForTimeout(800);
        await tap(page, submit);
        await expect(confirm).toBeVisible();
        await page.waitForTimeout(600);
        await tap(page, confirm.getByRole('button', { name: 'Submit', exact: true }));
        await expect(main.getByRole('heading', { name: 'Your evaluation' })).toHaveCount(0);
        expect(state.submits).toEqual([400, 200]);
      });

      await shot('readers', async () => {
        const record = main.getByRole('region', { name: 'Evaluation', exact: true });
        const list = record.getByRole('group', { name: ITEM }).getByRole('listitem');
        await expect(list).toHaveText(GOALS.map((g) => (g.shown ? `${g.text} (by ${g.shown})` : g.text)));
        await centre(page, list.first());
        await page.waitForTimeout(2500);
      });
    });

    expect(state.problems).toEqual([]);
    expect(state.writes).toEqual([]);
    await expect(page.locator('body')).not.toContainText(DEV_SERVER);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
