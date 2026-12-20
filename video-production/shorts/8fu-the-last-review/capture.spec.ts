import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { join } from 'node:path';
import { createInterface, type Interface } from 'node:readline';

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
 * Short 8FU — "See Last Year's Review While You Write This One", on a phone,
 * as the evaluator writing a member's annual review, who also wrote the
 * member's review last year and so may open it.
 *
 * The form is graded by section: Operational performance (60%) and
 * Professionalism (40%), one rated item each, and an ungraded Development
 * section holding Progress since the last review and Goals for the coming
 * year. Last year's finalized review on the same form rated Fireground skills
 * Meets, which the evaluator regraded to Exceeds with a reason, and Teamwork
 * Meets, so the overall stood at Exceeds; it set two goals, one with a target
 * date. This year's draft opens with its ratings given and Progress since
 * the last review blank. The Last review card sits under the steps (on a
 * phone the side column follows the form). The evaluator writes how last
 * year's goals went and saves the draft, then opens the last review.
 *
 * Every grade and the card itself are the backend's, through
 * last_review_backend.py: the card is previous_review_summary over last
 * year's detail, whose grades are grade_content on its evaluator's part, as
 * detail and _previous_review compute them; the live grades on this year's
 * draft are the grades endpoint's body; the form, both evaluator parts and
 * every served detail and saved body are validated against the backend's
 * schemas and checks. The capture asserts the one PUT is the draft with
 * exactly the progress text added, that it is the only write, and that no GET
 * is left to the signIn fixtures' catch-all. Every name is invented.
 */

const SHORT = '8fu-the-last-review';
const PERMISSIONS = [...TEST_USER.permissions, 'evaluations.conduct'];
const VIEWER = { ...TEST_USER, first_name: 'Dana', last_name: 'Holloway', full_name: 'Dana Holloway' };

const YEAR = zoneDay(0).getUTCFullYear();
const THIS = String(YEAR);
const LAST = String(YEAR - 1);
const NEXT = String(YEAR + 1);

const MEMBER = { id: 'u-dunmore', name: 'Casey Dunmore' };
const EVALUATOR = { id: TEST_USER.id, name: 'Dana Holloway' };
const period = (y: string) => ({ id: `per-${y}`, name: `${y} annual reviews`, start: `${y}-01-01`, end: `${y}-12-31` });
const CURRENT = period(THIS);
const PREVIOUS = period(LAST);
const CURRENT_ID = `ev-${THIS}-dunmore`;
const PREVIOUS_ID = `ev-${LAST}-dunmore`;

const LEVELS = [
  { value: 1, label: 'Unsatisfactory' },
  { value: 2, label: 'Needs improvement' },
  { value: 3, label: 'Meets expectations' },
  { value: 4, label: 'Exceeds expectations' },
  { value: 5, label: 'Outstanding' },
];
// Every level of a published labeled scale describes its behavior.
const ANCHORS = [
  'Well below the standard',
  'Sometimes below the standard',
  'Meets the standard',
  'Often above the standard',
  'Well above the standard',
];
const scale = (key: string, label: string) => ({
  key,
  label,
  tool: 'labeled_scale',
  levels: LEVELS.map((l, i) => ({ ...l, anchor: ANCHORS[i] ?? '' })),
  comment: 'none',
  weight: 100,
});

const PROGRESS = 'Progress since the last review';
const GOALS_ITEM = 'Goals for the coming year';
const FORM = {
  overall_mode: 'sectioned',
  sections: [
    {
      key: 'operational',
      title: 'Operational performance',
      weight: 60,
      items: [scale('fireground', 'Fireground skills')],
    },
    { key: 'professionalism', title: 'Professionalism', weight: 40, items: [scale('teamwork', 'Teamwork')] },
    {
      key: 'development',
      title: 'Development',
      items: [
        {
          key: 'progress',
          label: PROGRESS,
          help_text: 'How the member did on the goals the last review set.',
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

const SET_THEN = [
  { id: 'goal-1', text: 'Earn Driver Operator certification.', target_date: `${LAST}-09-30` },
  { id: 'goal-2', text: 'Lead a hose-handling drill for the recruits.', target_date: null },
];
const OVERRIDE_REASON = 'Ran the crew at the Birch Lane drill and coached two new members.';

interface Answer {
  rating?: number | null;
  na?: boolean;
  text?: string | null;
  goals?: { id: string; text: string; target_date: string | null }[];
}
interface Content {
  answers: Record<string, Answer>;
  section_grades?: Record<string, { level: number; reason: string }>;
}

const LAST_YEAR: Content = {
  answers: {
    fireground: { rating: 3 },
    teamwork: { rating: 3 },
    progress: { text: 'A first year on the engine company, learning fast.' },
    goals: { goals: SET_THEN },
  },
  section_grades: { operational: { level: 4, reason: OVERRIDE_REASON } },
};
const DRAFT: Content = {
  answers: {
    fireground: { rating: 4 },
    teamwork: { rating: 3 },
    goals: {
      goals: [{ id: 'goal-1', text: 'Lead the spring pump-testing day.', target_date: `${NEXT}-05-31` }],
    },
  },
};
const WRITTEN = 'Earned Driver Operator in August. The recruit drill is set for January.';

/**
 * The backend's answers, kept running so each request answers at once.
 * last_review_backend.py imports the backend, so it needs an interpreter with
 * the backend's packages (VIDEO_BACKEND_PYTHON, else python3). If it exits,
 * every pending answer is refused with what it printed.
 */
class Backend {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly lines: Interface;
  private readonly waiting: { resolve: (line: string) => void; reject: (error: Error) => void }[] = [];
  private failure: Error | null = null;
  private stderr = '';
  readonly ready: Promise<string>;

  constructor() {
    const python = process.env.VIDEO_BACKEND_PYTHON || 'python3';
    this.child = spawn(python, ['-I', join(VIDEO_ROOT, 'shorts', SHORT, 'last_review_backend.py')]);
    this.child.stderr.on('data', (chunk: Buffer) => {
      this.stderr = (this.stderr + chunk.toString()).slice(-3000);
    });
    this.lines = createInterface({ input: this.child.stdout });
    this.ready = this.next();
    this.lines.on('line', (line) => this.waiting.shift()?.resolve(line));
    const fail = (why: string) => {
      this.failure = new Error(
        `last_review_backend.py ${why}. Set VIDEO_BACKEND_PYTHON to a backend Python.\n${this.stderr}`
      );
      for (const pending of this.waiting.splice(0)) pending.reject(this.failure);
    };
    this.child.on('error', (error) => fail(`could not start ${python}: ${error.message}`));
    this.child.on('exit', (code, signal) => fail(`exited (${signal ?? `code ${String(code)}`})`));
  }

  private next(): Promise<string> {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => this.waiting.push({ resolve, reject }));
  }

  raw(...request: unknown[]): Promise<string> {
    const answer = this.next();
    this.child.stdin.write(`${JSON.stringify(request)}\n`);
    return answer;
  }

  async ask<T>(...request: unknown[]): Promise<T> {
    return JSON.parse(await this.raw(...request)) as T;
  }

  stop(): void {
    this.child.removeAllListeners('exit');
    this.lines.close();
    this.child.kill();
  }
}

interface Summary {
  evaluation_id: string;
  period_name: string | null;
  overall: string | null;
  sections: { key: string; title: string; label: string }[];
  goals: { key: string; label: string; text: string; target_date?: string | null }[];
}
interface Form {
  definition: unknown;
  workflow: { steps: { key: string; type: string; label: string; due_days: number }[] };
  problems: string[];
}

const state = {
  served: [] as [string, unknown][],
  saved: [] as { content: Content }[],
  graded: 0,
  writes: [] as string[],
  unmocked: new Set<string>(),
};

const after = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function mock(page: Page, backend: Backend) {
  const form = await backend.ask<Form>('form', FORM, [
    { content: LAST_YEAR, submitted: true },
    { content: DRAFT, submitted: false },
  ]);
  expect(form.problems).toEqual([]);
  const definition = form.definition;

  const previous = await backend.ask<{ grades: unknown; summary: Summary | null }>('previous', definition, {
    id: PREVIOUS_ID,
    period_name: PREVIOUS.name,
    period_start: PREVIOUS.start,
    period_end: PREVIOUS.end,
    content: LAST_YEAR,
  });
  // The grades that stood: Operational performance at the evaluator's grade,
  // not the Meets its rating calculates, and the overall counting it so.
  expect(previous.summary).toMatchObject({
    evaluation_id: PREVIOUS_ID,
    period_name: PREVIOUS.name,
    overall: 'Exceeds expectations',
    sections: [
      { key: 'operational', title: 'Operational performance', label: 'Exceeds expectations' },
      { key: 'professionalism', title: 'Professionalism', label: 'Meets expectations' },
    ],
  });
  expect(previous.summary?.goals.map((g) => [g.label, g.text, g.target_date ?? null])).toEqual([
    [`${GOALS_ITEM}, goal 1`, SET_THEN[0]?.text, SET_THEN[0]?.target_date],
    [`${GOALS_ITEM}, goal 2`, SET_THEN[1]?.text, null],
  ]);

  let draft: Content = DRAFT;
  const FINALIZED_AT = `${THIS}-02-20T16:00:00Z`;

  const steps = (y: typeof CURRENT, finalized: boolean) =>
    form.workflow.steps.map((step, order) => {
      const due = after(y.end, step.due_days);
      const status = finalized
        ? 'completed'
        : step.type === 'self_evaluation'
          ? 'completed'
          : step.type === 'evaluator'
            ? 'open'
            : 'pending';
      return {
        key: step.key,
        type: step.type,
        label: step.label,
        order,
        status,
        due_date: due,
        completed_at: status === 'completed' ? (finalized ? FINALIZED_AT : `${THIS}-12-08T19:00:00Z`) : null,
        assignee: null,
      };
    });

  const base = (id: string, y: typeof CURRENT) => ({
    id,
    member: MEMBER,
    evaluator: EVALUATOR,
    period_id: y.id,
    period_name: y.name,
    period_start: y.start,
    period_end: y.end,
    template_name: 'Annual Member Evaluation',
    kind: 'annual',
    coverage_start: y.start,
    coverage_end: y.end,
    excluded_ranges: [],
    includes_officer_sections: false,
    definition,
    overall_levels: LEVELS,
    data: {},
    sources: [],
    suggested_scores: {},
    suggested_ranges: {},
    scoring_bands: {},
    weighted_overall: null,
    signatures: [],
    revision: 1,
    amendments: [],
    response_document_available: false,
    calibration_flags: [],
    goals_under_review: null,
  });

  const viewer = (editing: boolean) => ({
    is_member: false,
    is_evaluator: true,
    reads_content: true,
    can_edit_self_evaluation: false,
    can_edit_evaluation: editing,
    can_refresh_data: false,
    can_calibrate: false,
    can_sign: null,
    can_delete: false,
    can_amend: false,
    can_assign_steps: false,
    can_respond: false,
  });

  const current = async () => ({
    ...base(CURRENT_ID, CURRENT),
    status: 'in_progress',
    current_step: 'Evaluator',
    current_step_due: after(CURRENT.end, 30),
    created_at: `${THIS}-12-01T15:00:00Z`,
    steps: steps(CURRENT, false),
    data_taken_at: `${THIS}-12-01T15:00:00Z`,
    parts: [
      {
        kind: 'evaluator',
        status: 'draft',
        content: draft,
        submitted_at: null,
        updated_at: `${THIS}-12-16T18:00:00Z`,
      },
    ],
    // As the service does: grade_content on the evaluator's stored part.
    grades: await backend.ask('grades', { definition, content: draft }),
    document_available: false,
    response_due: null,
    previous_review: previous.summary,
    viewer: viewer(true),
  });

  const lastYear = () => ({
    ...base(PREVIOUS_ID, PREVIOUS),
    status: 'finalized',
    current_step: null,
    current_step_due: null,
    created_at: `${LAST}-12-01T15:00:00Z`,
    steps: steps(PREVIOUS, true),
    data_taken_at: `${LAST}-12-01T15:00:00Z`,
    parts: [
      {
        kind: 'evaluator',
        status: 'submitted',
        content: LAST_YEAR,
        submitted_at: `${THIS}-01-12T17:00:00Z`,
        updated_at: `${THIS}-01-12T17:00:00Z`,
      },
    ],
    grades: previous.grades,
    document_available: true,
    response_due: after(FINALIZED_AT.slice(0, 10), 14),
    // detail reads the earlier review with include_previous=False.
    previous_review: null,
    viewer: viewer(false),
  });

  const serve = async (route: Route, body: unknown) => {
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
  await page.route('**/api/v1/evaluations**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace(/^.*\/api\/v1/, '');
    if (req.method() === 'POST' && path === '/evaluations/grades') {
      state.graded += 1;
      const body = await backend.raw('grades', req.postDataJSON());
      return route.fulfill({ status: 200, contentType: 'application/json', body });
    }
    if (req.method() === 'PUT' && path === `/evaluations/${CURRENT_ID}/parts/evaluator`) {
      const body = req.postDataJSON() as { content: Content };
      state.saved.push(body);
      draft = body.content;
      return serve(route, await current());
    }
    if (req.method() !== 'GET') {
      state.writes.push(`${req.method()} ${path}`);
      return json(route, { detail: 'unexpected' }, 405);
    }
    if (path === '/evaluations/attention') return json(route, { mine: 1, overdue: 0 });
    if (path === `/evaluations/${CURRENT_ID}`) return serve(route, await current());
    if (path === `/evaluations/${PREVIOUS_ID}`) return serve(route, lastYear());
    return json(route, { detail: 'Not found' }, 404);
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
  page.on('request', (r) => {
    const url = r.url();
    if (
      url.includes('/api/v1/') &&
      r.method() !== 'GET' &&
      !url.includes(`/evaluations/${CURRENT_ID}/parts/evaluator`) &&
      !url.includes('/evaluations/grades')
    ) {
      state.writes.push(`${r.method()} ${new URL(url).pathname}`);
    }
  });
  // The fixtures' catch-all answers anything nobody mocked with `{}`.
  page.on('response', async (res) => {
    const req = res.request();
    if (req.method() !== 'GET' || !res.url().includes('/api/v1/')) return;
    const body = await res.text().catch(() => '');
    if (body.trim() === '{}') state.unmocked.add(`GET ${new URL(res.url()).pathname}`);
  });

  const backend = new Backend();
  try {
    expect(await backend.ready).toBe('"ready"');
    await prepare(page);
    await signIn(page, { permissions: PERMISSIONS });
    await mock(page, backend);

    const main = page.getByRole('main');
    const card = main.getByRole('region', { name: 'Last review' });
    const editing = main.getByRole('region', { name: 'Your evaluation' });
    const progress = editing.getByRole('group', { name: PROGRESS, exact: true }).getByRole('textbox');
    const openLast = card.getByRole('link', { name: 'Open the last review' });

    await page.goto(`/reports/evaluations/${CURRENT_ID}`);
    await expect(main.getByRole('heading', { level: 1, name: MEMBER.name })).toBeVisible();
    await expect(card.getByText(new RegExp(`^${PREVIOUS.name}, Jan 1, ${LAST}`))).toBeVisible();
    await expect(card.getByText('Overall:')).toContainText('Exceeds expectations');
    await expect(card.getByRole('heading', { name: 'Goals set then' })).toBeVisible();
    await expect(card.getByText(`Target: Sep 30, ${LAST}`)).toBeVisible();
    await expect(progress).toHaveValue('');
    await settle(page);

    await recordShots(page, SHORT, async (shot) => {
      await shot('hook', async () => {
        await page.waitForTimeout(2500);
        await centre(page, card.getByRole('heading', { name: 'Last review' }));
        await page.waitForTimeout(1500);
      });

      await shot('grades', async () => {
        await centre(page, card.getByText('Professionalism'));
        await page.waitForTimeout(2500);
      });

      await shot('goals', async () => {
        await centre(page, card.getByText(SET_THEN[1]?.text ?? ''));
        await page.waitForTimeout(2500);
      });

      await shot('note', async () => {
        await centre(page, progress);
        await tap(page, progress);
        await progress.pressSequentially(WRITTEN, { delay: 25 });
        await expect(main.getByText('Unsaved changes')).toBeVisible();
        await tap(page, main.getByRole('button', { name: 'Save draft' }));
        await expect(main.getByText('All changes saved')).toBeVisible();
        expect(state.saved).toHaveLength(1);
      });

      await shot('open', async () => {
        await centre(page, openLast);
        await page.waitForTimeout(800);
        await tap(page, openLast);
        await expect(page).toHaveURL(new RegExp(`/reports/evaluations/${PREVIOUS_ID}$`));
        await expect(main.getByText(PREVIOUS.name).first()).toBeVisible();
        await settle(page);
      });

      await shot('who', async () => {
        // Last year's review has no earlier one of its own to summarise.
        await expect(card).toHaveCount(0);
        await centre(page, main.getByText(SET_THEN[0]?.text ?? '').first());
        await page.waitForTimeout(3000);
      });
    });

    // The one write: the draft, with exactly the progress text added.
    const sent = state.saved[0]?.content;
    expect(sent?.answers['progress']?.text).toBe(WRITTEN);
    expect(sent?.answers['fireground']?.rating).toBe(4);
    expect(sent?.answers['teamwork']?.rating).toBe(3);
    expect(sent?.answers['goals']?.goals?.map((g) => [g.text, g.target_date])).toEqual([
      ['Lead the spring pump-testing day.', `${NEXT}-05-31`],
    ]);
    expect(sent?.section_grades ?? {}).toEqual({});
    expect(state.graded).toBeGreaterThan(0);
    const checked = await backend.ask<{ problems: string[] }>('check', FORM, [
      ...state.served,
      ...state.saved.map((body) => ['PartWrite', body]),
    ]);
    expect(checked.problems).toEqual([]);
    expect(state.writes).toEqual([]);
    await expect(page.locator('body')).not.toContainText(DEV_SERVER);
    expect([...state.unmocked]).toEqual([]);
  } finally {
    backend.stop();
  }
});
