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
 * Short 8EE — "Rate Last Year's Goals", on a phone, as the evaluator of one
 * member's annual review, who also wrote the member's review last year and
 * so is shown its Last review card.
 *
 * The form is the annual starter's Development section: Last year's goals
 * (the Last review's goals tool), Strengths and Goals for the coming year,
 * with the starter's own labels and help text, on a form with no overall
 * grade. Last year's review on the same form set three goals. The evaluator's
 * draft already holds Strengths and next year's goal, and the member has
 * submitted their self-evaluation, rating the three goals themselves, so the
 * evaluator is not held for it. The last shot cuts to another member's first
 * review, where there is nothing to rate.
 *
 * Every answer about the content is the backend's own, through
 * goal_review_backend.py: the form is validated as TemplateDefinition, the
 * Last review card and the copy of the goals come from previous_review_summary
 * and goals_set over last year's part, a save runs save_part's checks against
 * the copied goal keys and stores what as_goal_list keeps, a submit runs
 * submit_part's checks over the saved part and words the refusal the way the
 * endpoint does, and every detail, write and submit body is checked against
 * the schema it stands in for. The capture asserts both PUTs carry the goal
 * ratings as tapped and typed, and that the only writes are those PUTs and
 * the two submits. Every GET the signIn fixtures' catch-all would answer with
 * `{}` is recorded and fails the capture. Every name is invented.
 */

const SHORT = '8ee-rating-last-years-goals';
const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.conduct'];

const YEAR = zoneDay(0).getUTCFullYear();
const LAST = String(YEAR - 1);
const NEXT = String(YEAR + 1);
const period = (y: string) => ({
  id: `per-${y}`,
  name: `${y} annual reviews`,
  start: `${y}-01-01`,
  end: `${y}-12-31`,
});
const PERIOD = period(String(YEAR));
const PREVIOUS = period(LAST);
const EVALUATOR = { id: TEST_USER.id, name: `${TEST_USER.first_name} ${TEST_USER.last_name}` };
const DRAFTED = `${String(YEAR)}-12-01T15:00:00Z`;
const SELF_SUBMITTED = `${String(YEAR)}-12-08T19:00:00Z`;

const ITEM = "Last year's goals";
const GOALS_ITEM = 'Goals for the coming year';
const FORM = {
  overall_mode: 'none',
  sections: [
    {
      key: 'development',
      title: 'Development',
      items: [
        {
          key: 'last_goals',
          label: ITEM,
          help_text: 'Whether each goal the last review set was met.',
          tool: 'goal_review',
          comment: 'none',
        },
        {
          key: 'strengths',
          label: 'Strengths',
          help_text: 'What the member does especially well.',
          tool: 'narrative',
          comment: 'none',
        },
        {
          key: 'goals',
          label: GOALS_ITEM,
          help_text: 'Specific goals, agreed with the member.',
          tool: 'goals',
          comment: 'none',
          include_in_self_evaluation: false,
        },
      ],
    },
  ],
};

/** Last year's goals, as last year's evaluator set them. */
const SET_THEN = [
  { id: 'goal-1', text: 'Earn Driver Operator certification.', target_date: `${LAST}-06-30` },
  { id: 'goal-2', text: 'Lead two hose drills.', target_date: null },
  { id: 'goal-3', text: 'Mentor a recruit through probation.', target_date: null },
];
const key = (n: number) => `goals:goal-${String(n)}`;
const label = (n: number) => `${GOALS_ITEM}, goal ${String(n)}`;
const PARTLY = 'Led one of the two.';

interface Rating {
  result?: string | null;
  comment?: string | null;
}
interface Answer {
  text?: string | null;
  goals?: { id: string; text: string; target_date: string | null }[];
  goal_ratings?: Record<string, Rating>;
}
interface Content {
  answers: Record<string, Answer>;
}
interface Frozen {
  evaluation_id: string;
  period_name: string;
  period_start: string;
  period_end: string;
  goals: { key: string; label: string; text: string; target_date?: string }[];
}

/**
 * goal_review_backend.py, started once: it answers as the backend does, one
 * JSON line per request. Importing the backend takes seconds, so a process
 * per save would leave the page waiting on camera.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly waiting: ((line: string) => void)[] = [];
  private readonly failing: ((error: Error) => void)[] = [];
  private exited: Error | null = null;
  private stderr = '';
  readonly ready: Promise<unknown>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    const script = join(VIDEO_ROOT, 'shorts', SHORT, 'goal_review_backend.py');
    this.child = spawn(python, ['-I', script]);
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-4000);
    });
    createInterface({ input: this.child.stdout, crlfDelay: Infinity }).on('line', (line) =>
      this.waiting.shift()?.(line)
    );
    // One listener for the process, not one per request: every request
    // waiting when it exits is refused with what it printed.
    this.child.once('exit', (code) => {
      this.exited = new Error(`goal_review_backend.py exited (${String(code)}): ${this.stderr}`);
      for (const reject of this.failing.splice(0)) reject(this.exited);
      this.waiting.length = 0;
    });
    this.ready = this.next();
  }

  private next(): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (this.exited) return reject(this.exited);
      this.failing.push(reject);
      this.waiting.push((line) => {
        this.failing.shift();
        resolve(JSON.parse(line));
      });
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
interface Saved {
  status: number;
  content?: Content;
  detail?: string;
}

/** One member's review this year, as the page is served it. */
interface Review {
  id: string;
  member: { id: string; name: string };
  previous: unknown;
  frozen: Frozen | null;
  saved: Content;
  own: Content;
  submitted: boolean;
}

/**
 * A PUT's goal ratings, a comment never typed read as null: after the first
 * save the page edits the part as the server stored it, which spells it so.
 */
const ratings = (content: Content | undefined) =>
  Object.fromEntries(
    Object.entries(content?.answers['last_goals']?.goal_ratings ?? {}).map(([k, r]) => [
      k,
      { result: r.result ?? null, comment: r.comment ?? null },
    ])
  );

const state = {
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
  const stored = async (kind: string, content: Content, keys: string[]) => {
    const saved = await backend.ask<Saved>('save', form.definition, kind, content, keys);
    if (!saved.content) throw new Error(`could not store a ${kind} part: ${saved.detail ?? ''}`);
    return saved.content;
  };

  const previous = await backend.ask<{ summary: unknown; frozen: Frozen | null }>('previous', form.definition, {
    id: `ev-${LAST}-u-ellis`,
    period_name: PREVIOUS.name,
    period_start: PREVIOUS.start,
    period_end: PREVIOUS.end,
    content: {
      answers: {
        last_goals: {},
        strengths: { text: 'A quick learner on the engine.' },
        goals: { goals: SET_THEN },
      },
    },
  });
  expect(previous.frozen?.goals.map((g) => [g.key, g.label, g.text])).toEqual(
    SET_THEN.map((g, i) => [key(i + 1), label(i + 1), g.text])
  );
  const keys = previous.frozen?.goals.map((g) => g.key) ?? [];

  const strengths = { text: 'Calm on the fireground, and always first to help a newer member with their gear.' };
  const nextGoals = {
    goals: [{ id: 'goal-1', text: 'Lead the spring pump-testing day.', target_date: `${NEXT}-05-31` }],
  };
  const ellis: Review = {
    id: 'ev-this-u-ellis',
    member: { id: 'u-ellis', name: 'Jamie Ellis' },
    previous: previous.summary,
    frozen: previous.frozen,
    saved: await stored('evaluator', { answers: { strengths, goals: nextGoals } }, keys),
    own: await stored(
      'self_evaluation',
      {
        answers: {
          last_goals: {
            goal_ratings: {
              [key(1)]: { result: 'met' },
              [key(2)]: { result: 'met', comment: 'Ran both on the training ground.' },
              [key(3)]: { result: 'not_applicable' },
            },
          },
          strengths: { text: 'Getting faster on hose deployment.' },
        },
      },
      keys
    ),
    submitted: false,
  };
  const quinn: Review = {
    id: 'ev-this-u-quinn',
    member: { id: 'u-quinn', name: 'Taylor Quinn' },
    previous: null,
    frozen: null,
    saved: await stored(
      'evaluator',
      { answers: { strengths: { text: 'Keen, and quick to learn the apparatus.' } } },
      []
    ),
    own: await stored('self_evaluation', { answers: { strengths: { text: 'Learning the pumps.' } } }, []),
    submitted: false,
  };
  const reviews = new Map([ellis, quinn].map((r) => [r.id, r]));

  const detail = (review: Review) => {
    const done = review.submitted;
    const stepStatus = (type: string) => {
      if (type === 'self_evaluation') return 'completed';
      if (type === 'evaluator') return done ? 'completed' : 'open';
      return done ? 'open' : 'pending';
    };
    return {
      id: review.id,
      member: review.member,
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
            ? SELF_SUBMITTED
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
          content: review.saved,
          submitted_at: done ? new Date().toISOString() : null,
          updated_at: new Date().toISOString(),
        },
        {
          kind: 'self_evaluation',
          status: 'submitted',
          content: review.own,
          submitted_at: SELF_SUBMITTED,
          updated_at: SELF_SUBMITTED,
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
      previous_review: review.previous,
      goals_under_review: review.frozen,
      viewer: {
        is_member: false,
        is_evaluator: true,
        reads_content: true,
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

  const checked = async (schema: string, body: unknown) => {
    const answer = await backend.ask<{ problems: string[] }>('check', schema, body);
    for (const problem of answer.problems) state.problems.push(`${schema}: ${problem}`);
  };
  const serve = async (route: Route, schema: string, body: unknown, status = 200) => {
    await checked(schema, body);
    return json(route, body, status);
  };
  const goalKeys = (review: Review) => review.frozen?.goals.map((g) => g.key) ?? [];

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
    const match = /^\/evaluations\/([^/]+)(\/.*)?$/.exec(path);
    const review = reviews.get(match?.[1] ?? '');
    const rest = match?.[2] ?? '';
    if (method === 'GET') {
      if (path === '/evaluations/attention') return json(route, { mine: 2, overdue: 0 });
      if (review && rest === '') return serve(route, 'EvaluationDetail', detail(review));
      return json(route, { detail: 'Not found' }, 404);
    }
    if (review === ellis && method === 'PUT' && rest === '/parts/evaluator') {
      const body = req.postDataJSON() as { content: Content };
      await checked('PartWrite', body);
      state.puts.push(body.content);
      const saved = await backend.ask<Saved>('save', form.definition, 'evaluator', body.content, goalKeys(review));
      if (saved.status !== 200 || !saved.content) return json(route, { detail: saved.detail }, saved.status);
      review.saved = saved.content;
      return serve(route, 'EvaluationDetail', detail(review));
    }
    if (review === ellis && method === 'POST' && rest === '/parts/evaluator/submit') {
      const result = await backend.ask<{ status: number; detail?: string }>(
        'submit',
        form.definition,
        'evaluator',
        review.saved,
        goalKeys(review)
      );
      state.submits.push(result.status);
      if (result.status !== 200) return json(route, { detail: result.detail }, result.status);
      review.submitted = true;
      return serve(route, 'SubmitResult', { outcome: 'submitted', evaluation: detail(review) });
    }
    state.writes.push(`${method} ${path}`);
    return json(route, { detail: 'unexpected' }, 405);
  });
}

test.use({ viewport: SCREEN, deviceScaleFactor: SCALE, timezoneId: ZONE });

test(`capture ${SHORT}`, async ({ page }) => {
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
    'PUT /evaluations/ev-this-u-ellis/parts/evaluator',
    'POST /evaluations/ev-this-u-ellis/parts/evaluator/submit',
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
    const editing = main.getByRole('region', { name: 'Your evaluation' });
    const item = editing.getByRole('group', { name: ITEM, exact: true });
    const goal = (n: number) => item.getByRole('radiogroup', { name: `${label(n)} result` });
    const result = (n: number, name: string) => goal(n).getByRole('radio', { name, exact: true });
    const comment = (n: number) => item.getByLabel(`Comment on ${label(n)}`);
    const lastReview = main.getByRole('region', { name: 'Last review' });
    const submit = main.getByRole('button', { name: 'Submit', exact: true });
    const confirm = page.getByRole('dialog', { name: 'Submit the evaluation?' });
    const refusal = `Fix the following: '${ITEM}': rate each of the last review's goals.`;

    await page.goto('/reports/evaluations/ev-this-u-ellis');
    await expect(main.getByRole('heading', { level: 1, name: 'Jamie Ellis' })).toBeVisible();
    await expect(item.getByText(`Goals set in the review for ${PREVIOUS.name}.`)).toBeVisible();
    await expect(item.getByRole('radio', { checked: true })).toHaveCount(0);
    await expect(lastReview.getByRole('heading', { name: 'Goals set then' })).toBeVisible();
    await settle(page);
    await centre(page, lastReview.getByRole('heading', { name: 'Goals set then' }));

    await recordShots(page, SHORT, async (shot) => {
      await shot('hook', async () => {
        await expect(lastReview.getByText(SET_THEN[0]?.text ?? '')).toBeInViewport();
        await page.waitForTimeout(3200);
        await centre(page, item.getByText('Whether each goal the last review set was met.'));
        await expect(item.getByText(SET_THEN[0]?.text ?? '')).toBeVisible();
        await expect(item.getByText(`Target: Jun 30, ${LAST}`)).toBeVisible();
        await page.waitForTimeout(1500);
      });

      await shot('choices', async () => {
        await centre(page, goal(1));
        await tap(page, result(1, 'Met'));
        await expect(result(1, 'Met')).toBeChecked();
        await centre(page, goal(2));
        await tap(page, result(2, 'Partly met'));
        await tap(page, comment(2));
        await comment(2).pressSequentially(PARTLY, { delay: 25 });
      });

      await shot('refused', async () => {
        await tap(page, submit);
        await expect(confirm).toBeVisible();
        await page.waitForTimeout(400);
        await tap(page, confirm.getByRole('button', { name: 'Submit', exact: true }));
        await expect(page.getByText(refusal, { exact: true })).toBeVisible();
        expect(state.submits).toEqual([400]);
        // Submit saved the draft first: two goals rated, the third left out.
        expect(state.puts).toHaveLength(1);
        expect(ratings(state.puts[0])).toEqual({
          [key(1)]: { result: 'met', comment: null },
          [key(2)]: { result: 'partly_met', comment: PARTLY },
        });
        // The goal left unrated, under the notice.
        await centre(page, goal(3));
        await tap(page, page.getByRole('button', { name: 'Close this notice' }));
        await expect(page.getByText(refusal, { exact: true })).toHaveCount(0);
      });

      await shot('submit', async () => {
        await centre(page, goal(3));
        await tap(page, result(3, 'No longer applies'));
        await expect(main.getByText('Unsaved changes')).toBeVisible();
        // Submit saves the unsaved draft first, then submits it.
        await tap(page, submit);
        await expect(confirm).toBeVisible();
        await page.waitForTimeout(400);
        await tap(page, confirm.getByRole('button', { name: 'Submit', exact: true }));
        await expect(editing).toHaveCount(0);
        expect(state.submits).toEqual([400, 200]);
        expect(state.puts).toHaveLength(2);
        expect(ratings(state.puts[1])).toEqual({
          [key(1)]: { result: 'met', comment: null },
          [key(2)]: { result: 'partly_met', comment: PARTLY },
          [key(3)]: { result: 'not_applicable', comment: null },
        });
        // Nothing else on the form changed.
        expect(state.puts[1]?.answers['strengths']?.text).toMatch(/^Calm on the fireground/);
        expect(state.puts[1]?.answers['goals']?.goals?.map((g) => g.text)).toEqual([
          'Lead the spring pump-testing day.',
        ]);
      });

      await shot(
        'readers',
        async () => {
          const record = main.getByRole('region', { name: 'Evaluation', exact: true });
          const rated = record.getByRole('group', { name: ITEM, exact: true });
          await expect(rated.getByText('Partly met', { exact: true })).toBeVisible();
          await expect(rated.getByText('No longer applies', { exact: true })).toBeVisible();
          await centre(page, rated.getByText(SET_THEN[1]?.text ?? ''));
          await page.waitForTimeout(2500);
        },
        async () => {
          await page.goto('/reports/evaluations/ev-this-u-quinn');
          const notAsked = editing.getByRole('group', { name: `${ITEM} Not asked on this review`, exact: true });
          await expect(main.getByRole('heading', { level: 1, name: 'Taylor Quinn' })).toBeVisible();
          await expect(notAsked).toBeVisible();
          await expect(lastReview).toHaveCount(0);
          await settle(page);
          await centre(page, notAsked);
        }
      );

      await shot('none', async () => {
        await expect(
          editing.getByText('There are no goals from an earlier review on this form, so there is nothing to rate here.')
        ).toBeInViewport();
        await page.waitForTimeout(3000);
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
